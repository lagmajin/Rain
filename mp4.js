'use strict';

// Small ISO BMFF (MP4) writer for WebCodecs output. H.264 samples arrive in
// AVCC length-prefixed form with an avcC record; AAC samples carry an
// AudioSpecificConfig. Every sample is stored as its own chunk, in time order.
function muxMp4({width,height,fps,video,audio}){
  const bytes=(...parts)=>{
    let total=0;
    for(const p of parts)total+=p.length;
    const out=new Uint8Array(total);
    let at=0;
    for(const p of parts){out.set(p,at);at+=p.length}
    return out;
  };
  const u8=n=>new Uint8Array([n&255]);
  const u16=n=>new Uint8Array([(n>>8)&255,n&255]);
  const u32=n=>new Uint8Array([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]);
  const ascii=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
  const zeros=n=>new Uint8Array(n);
  const box=(type,...parts)=>{
    const body=bytes(...parts);
    const out=new Uint8Array(8+body.length);
    new DataView(out.buffer).setUint32(0,out.length);
    out.set(ascii(type),4);out.set(body,8);
    return out;
  };
  const fbox=(type,version,flags,...parts)=>
    box(type,u8(version),u8(flags>>16),u8(flags>>8),u8(flags),...parts.map(p=>p));
  const matrix=bytes(u32(0x10000),u32(0),u32(0),u32(0),u32(0x10000),u32(0),u32(0),u32(0),u32(0x40000000));

  const vTimescale=90000;
  const delta=Math.round(vTimescale/fps);
  const vCount=video.samples.length;
  const vDuration=delta*vCount;
  const vDurMs=Math.round(vCount/fps*1000);
  const hasAudio=!!(audio&&audio.samples&&audio.samples.length);
  let audioTicks=0;
  if(hasAudio)for(const s of audio.samples)audioTicks+=Math.max(1,Math.round(s.duration/1e6*audio.sampleRate));
  const aDurMs=hasAudio?Math.round(audioTicks/audio.sampleRate*1000):0;

  // Store samples from both tracks in time order inside a single mdat.
  const timeline=[];
  video.samples.forEach((s,i)=>timeline.push({track:0,index:i,data:s.data,ts:i/fps}));
  if(hasAudio)audio.samples.forEach((s,i)=>timeline.push({track:1,index:i,data:s.data,ts:s.timestamp/1e6}));
  timeline.sort((a,b)=>a.ts-b.ts||a.track-b.track);
  const offsets=[[],[]];

  function desc(tag,payload){
    if(payload.length<128)return bytes(u8(tag),u8(payload.length),payload);
    return bytes(u8(tag),u8(0x80|((payload.length>>21)&127)),
      u8(0x80|((payload.length>>14)&127)),u8(0x80|((payload.length>>7)&127)),u8(payload.length&127),payload);
  }
  function stblAudio(offs){
    const samples=audio.samples;
    const runs=[];
    for(const s of samples){
      const d=Math.max(1,Math.round(s.duration/1e6*audio.sampleRate));
      if(runs.length&&runs[runs.length-1].delta===d)runs[runs.length-1].count++;
      else runs.push({count:1,delta:d});
    }
    const channels=audio.channels===1?1:2;
    const bitrate=Math.round(audio.bitrate||192000);
    const decoderConfig=bytes(
      u8(0x40),u8(0x15),zeros(3),u32(bitrate),u32(bitrate),
      desc(0x05,audio.description));
    const es=desc(0x03,bytes(u16(2),u8(0),desc(0x04,decoderConfig),desc(0x06,u8(2))));
    const esds=fbox('esds',0,0,es);
    const mp4a=box('mp4a',zeros(6),u16(1),zeros(8),u16(channels),u16(16),zeros(4),
      u32(audio.sampleRate*65536),esds);
    return box('stbl',
      fbox('stsd',0,0,u32(1),mp4a),
      fbox('stts',0,0,u32(runs.length),...runs.map(r=>bytes(u32(r.count),u32(r.delta)))),
      fbox('stsc',0,0,u32(1),u32(1),u32(1),u32(1)),
      fbox('stsz',0,0,u32(0),u32(samples.length),...samples.map(s=>u32(s.data.length))),
      fbox('stco',0,0,u32(offs.length),...offs.map(u32)));
  }

  const ftyp=box('ftyp',ascii('isom'),u32(0x200),ascii('isom'),ascii('iso2'),ascii('avc1'),ascii('mp41'));
  const dinf=box('dinf',fbox('dref',0,0,u32(1),fbox('url ',0,1)));

  function buildMoov(offTable){
    const avc1=box('avc1',zeros(6),u16(1),zeros(16),u16(width),u16(height),
      u32(0x480000),u32(0x480000),zeros(4),u16(1),zeros(32),u16(0x18),u16(0xFFFF),
      box('avcC',video.description));
    const keys=[];
    video.samples.forEach((s,i)=>{if(s.key)keys.push(i+1)});
    const stss=keys.length?fbox('stss',0,0,u32(keys.length),...keys.map(u32)):new Uint8Array(0);
    const stblVideo=box('stbl',
      fbox('stsd',0,0,u32(1),avc1),
      fbox('stts',0,0,u32(1),u32(vCount),u32(delta)),
      stss,
      fbox('stsc',0,0,u32(1),u32(1),u32(1),u32(1)),
      fbox('stsz',0,0,u32(0),u32(vCount),...video.samples.map(s=>u32(s.data.length))),
      fbox('stco',0,0,u32(offTable[0].length),...offTable[0].map(u32)));
    const mdiaVideo=box('mdia',
      fbox('mdhd',0,0,u32(0),u32(0),u32(vTimescale),u32(vDuration),u16(0x55c4),u16(0)),
      fbox('hdlr',0,0,u32(0),ascii('vide'),zeros(12),ascii('VideoHandler'),u8(0)),
      box('minf',fbox('vmhd',0,1,u16(0),zeros(6)),dinf,stblVideo));
    const traks=[box('trak',
      fbox('tkhd',0,3,u32(0),u32(0),u32(1),u32(0),u32(vDurMs),zeros(8),u16(0),u16(0),u16(0),matrix,
        u32(width*65536),u32(height*65536)),
      mdiaVideo)];
    if(hasAudio){
      const stbl=stblAudio(offTable[1]);
      const mdiaAudio=box('mdia',
        fbox('mdhd',0,0,u32(0),u32(0),u32(audio.sampleRate),u32(audioTicks),u16(0x55c4),u16(0)),
        fbox('hdlr',0,0,u32(0),ascii('soun'),zeros(12),ascii('SoundHandler'),u8(0)),
        box('minf',fbox('smhd',0,0,zeros(4)),dinf,stbl));
      traks.push(box('trak',
        fbox('tkhd',0,3,u32(0),u32(0),u32(2),u32(0),u32(aDurMs),zeros(8),
          u16(0),u16(0),u16(0x100),matrix,u32(0),u32(0)),
        mdiaAudio));
    }
    const duration=Math.max(vDurMs,aDurMs);
    return box('moov',
      fbox('mvhd',0,0,u32(0),u32(0),u32(1000),u32(duration),u32(0x10000),u16(0x100),zeros(10),matrix,zeros(24),
        u32(hasAudio?3:2)),
      ...traks);
  }

  // stco entries hold absolute file offsets, so size the moov once with
  // placeholders, then rebuild it with the real offsets.
  const empty=[new Array(vCount).fill(0),hasAudio?new Array(audio.samples.length).fill(0):null];
  const mdatStart=ftyp.length+buildMoov(empty).length+8;
  let cursor=mdatStart;
  for(const item of timeline){
    offsets[item.track][item.index]=cursor;
    cursor+=item.data.length;
  }
  const moov=buildMoov([offsets[0],hasAudio?offsets[1]:null]);
  const mdat=box('mdat',bytes(...timeline.map(t=>t.data)));
  return new Blob([ftyp,moov,mdat],{type:'video/mp4'});
}
