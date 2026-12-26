// Shared sample generator for the live worklet and fixed-clock export.
class ForestSound {
  constructor(rate,paths,echo=true,detail=true,advanced=true,volume=true){
    this.volume=volume;
    this.advanced=advanced;this.whistle=0;this.w1=0;this.w2=0;
    this.detail=detail;this.breeze=new Float32Array(4);this.drift=[1,1];
    this.outdoor=new OutdoorMix(rate,paths);this.echo=echo;
    this.outdoor.volume=volume?1:0;this.outdoor.advanced=advanced?1:0;this.outdoor.mix=echo?1:0;this.outdoor.detail=detail?1:0;
    this.inputs=new Float32Array(4);this.output=new Float32Array(2);
    this.rate=rate;this.seed=4321;this.voices=[];this.g=this.r=0;
    this.filters=new Float32Array(12);
    this.time=0;this.density=1;this.side=[1,1];this.level=[1,1];this.shower=1;
    this.k=[40,270,900,4500,6600,1900].map(f=>1-Math.exp(-6.283185*f/rate));
  }
  noise(){
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    return this.seed/2147483648-1;
  }
  update({gust,rustle,hits},duration){
    this.wind=gust;this.leaves=rustle;
    // Independent smooth noise bands, indexed by elapsed seconds so their
    // timing does not depend on the number of voices or the playback FPS.
    const field=(t,seed)=>{
      const i=Math.floor(t),x=t-i;
      const hash=n=>{
        let h=Math.imul(n+seed,0x45d9f3b);
        h=Math.imul(h^(h>>>16),0x45d9f3b);
        return ((h^(h>>>16))>>>0)/2147483648-1;
      };
      return hash(i)+(hash(i+1)-hash(i))*x*x*(3-2*x);
    };
    const t=this.time;
    this.time+=duration;
    const rate=Math.min(2,hits.length/(duration*260));
    this.density+=(rate-this.density)*(1-Math.exp(-duration/.24));
    this.shower=Math.max(.46,Math.min(1.65,1+.50*field(t*.46,81)+
      .20*field(t*1.37,127)+.28*(this.density-1)+.16*gust));
    for(let c=0;c<2;c++){
      this.drift[c]=1+.33*field(t*.63-c*.35,71)+.16*field(t*1.88,31+c);
      this.side[c]=this.shower*(1+.22*field(t*1.9-c*.67,213)+.085*field(t*5,307+c));
    }
    for(const [wet,pan,amp,offset] of hits){
      if(this.voices.length>=96)break;
      // Short broadband impacts. Water has a softer attack and lower cutoff.
      const cutoff=(wet?3100:7400)*(1+.36*this.noise());
      const life=(wet ? .012 : .005)*(1+.38*this.noise());
      this.voices.push({pan,amp:amp*(wet ? .52 : .67)*Math.sqrt(this.shower),delay:Math.round(offset*duration*this.rate),
        body:0,base:0,attack:1,fast:1-Math.exp(-2*Math.PI*cutoff/this.rate),
        slow:1-Math.exp(-2*Math.PI*(wet?360:1450)/this.rate),
        rise:Math.exp(-1/(this.rate*(wet ? .00065 : .00025))),decay:Math.exp(-1/(this.rate*life))});
    }
  }
  fill(left,right){
    const f=this.filters,k=this.k;
    for(let i=0;i<left.length;i++){
      this.g+=((this.wind||0)-this.g)*.00022;
      this.r+=((this.leaves||0)-this.r)*.00045;
      const low=this.noise();
      // Only the strongest gusts excite this narrow band of turbulent noise.
      const gate=Math.max(0,Math.min(1,(this.g-.60)*5));
      this.whistle+=(gate-this.whistle)*(gate>this.whistle?.00015:.000055);
      const freq=230+320*this.whistle+65*this.g;
      const pole=.997;
      const howl=2*pole*Math.cos(6.283185*freq/this.rate)*this.w1-pole*pole*this.w2+.003*low;
      this.w2=this.w1;this.w1=howl;
      for(let c=0;c<2;c++){
        const x=this.noise(),y=this.noise(),j=6*c;
        this.level[c]+=(this.side[c]-this.level[c])*.0008;
        for(let b=0;b<6;b++)f[j+b]+=k[b]*((b<2?low:b<4?x:y)-f[j+b]);
        const breeze=this.breeze;
        breeze[c]+=.089*(y-breeze[c]);breeze[c+2]+=.019*(y-breeze[c+2]);
        this.inputs[c+2]=.064*this.whistle*howl*(c?.76:1)+(.33+.53*this.g)*(f[j+1]-f[j])+
          (.22+.09*this.g)*this.drift[c]*(breeze[c]-breeze[c+2]);
        (c?right:left)[i]=
          (.098+.035*this.g)*this.level[c]*(f[j+3]-f[j+2])+.086*this.r*(f[j+4]-f[j+5]);
      }
      for(let j=this.voices.length-1;j>=0;j--){
        const v=this.voices[j];
        if(v.delay-->0)continue;
        const x=this.noise();
        v.body+=v.fast*(x-v.body);v.base+=v.slow*(x-v.base);
        v.attack*=v.rise;
        const tap=v.amp*(1-v.attack)*(v.body-v.base);
        left[i]+=tap*(1-v.pan);right[i]+=tap*(1+v.pan);
        v.amp*=v.decay;
        if(v.amp<.0006)this.voices.splice(j,1);
      }
      this.inputs[0]=left[i];this.inputs[1]=right[i];
      this.outdoor.process(this.inputs,this.echo,this.output,this.detail,this.advanced,this.volume);
      left[i]=Math.tanh(this.output[0]);right[i]=Math.tanh(this.output[1]);
    }
  }
}

function forestProbe(){
  const samples=new Float32Array(22*Math.min(COUNT,4096));
  let bed,previous=null;
  function read(rt){
    const result=new Float32Array(rt.w*rt.h*4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,rt.fbo);
    gl.readPixels(0,0,rt.w,rt.h,gl.RGBA,gl.FLOAT,result);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
    return result;
  }
  return (t,dt)=>{
    if(pool&&!bed)bed=read(pool.bed);
    const state=trees?read(windModel.branches.current):null;
    let rustle=0;
    const hits=[],tips=[];
    if(state)for(let j=0;j<state.length;j+=4){
      rustle+=Math.hypot(state[j+2],state[j+3]);
      const k=j/4*3;
      if(pineMesh.tips[k+1]<5)tips.push([pineMesh.tips[k]+state[j],pineMesh.tips[k+1],pineMesh.tips[k+2]+state[j+1]]);
    }
    gl.bindBuffer(gl.COPY_READ_BUFFER,particleSolver.audioSource);
    gl.getBufferSubData(gl.COPY_READ_BUFFER,0,samples);
    gl.bindBuffer(gl.COPY_READ_BUFFER,null);
    for(let i=0;i<samples.length;i+=22){
      const x=samples[i+12],z=samples[i+13],when=samples[i+14];
      if(bed&&when>t-dt&&when<=t&&samples[i+15]>0&&Math.abs(x)<5&&z>=1&&z<8){
        const cell=Math.floor((z-1)*pool.bed.h/12)*pool.bed.w+Math.floor((x+8)*pool.bed.w/16);
        if(bed[cell*4]>.001)hits.push([1,-x/7,.018*Math.min(10,samples[i+15])/(1+z),1+(when-t)/dt]);
      }
      if(!previous||samples[i+3]!==previous[i+3]||samples[i+1]>5.4||samples[i+1]<1)continue;
      for(const [a,b,c] of tips){
        if(previous[i+1]>=b&&samples[i+1]<b&&(samples[i]-a)**2+(samples[i+2]-c)**2<.16){
          hits.push([0,Math.max(-.8,Math.min(.8,-a/7)),.045/(1+c*.17),(previous[i+1]-b)/(previous[i+1]-samples[i+1])]);break;
        }
      }
    }
    previous??=new Float32Array(samples.length);previous.set(samples);
    return {hits,rustle:state?Math.min(1,rustle*8/state.length):0,gust:STORM?squall(t).speed/10:0};
  };
}

async function startForestAudio(ctx){
  const code=OutdoorMix.toString()+'\n'+ForestSound.toString()+'\n'+`
    class RainProcessor extends AudioWorkletProcessor{
      constructor(options){super();this.s=new ForestSound(sampleRate,options.processorOptions.paths,options.processorOptions.echo,options.processorOptions.detail,options.processorOptions.advanced,options.processorOptions.volume);
        this.port.onmessage=e=>{this.s.volume=e.data.volume;this.s.echo=e.data.echo;this.s.detail=e.data.detail;this.s.advanced=e.data.advanced;this.s.update(e.data.signal,e.data.dt);};}
      process(inputs,outputs){this.s.fill(outputs[0][0],outputs[0][1]);return true;}
    }
    registerProcessor('forest-rain',RainProcessor);`;
  const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
  try{await ctx.audioWorklet.addModule(url);}finally{URL.revokeObjectURL(url);}
  const volume=document.getElementById("sound-3d");
  const advanced=document.getElementById("sound-wave");
  const echo=document.getElementById('sound-echo'),detail=document.getElementById('sound-detail');
  const node=new AudioWorkletNode(ctx,'forest-rain',{processorOptions:{paths:weatherPaths(),echo:echo.checked,detail:detail.checked,advanced:advanced.checked,volume:volume.checked},numberOfInputs:0,outputChannelCount:[2]});
  node.connect(ctx.destination);
  const sample=forestProbe();
  return (t,dt)=>node.port.postMessage({signal:sample(t,dt),dt,echo:echo.checked,detail:detail.checked,advanced:advanced.checked,volume:volume.checked});
}
