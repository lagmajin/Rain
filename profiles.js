'use strict';

// A profile contains only rendering parameters. Source media and paths stay local.
function weatherProfile(){
  return {
    version:1, ...layerProfile(), ...($('#physics').checked?{physics:true}:{}), ...(+cover.value?{cover:+cover.value}:{}), ...(+shake.value?{shake:+shake.value}:{}), ...($('#finish').checked?{}:{finish:false}), maskEnabled:$('#maskEnabled').checked, foreground:foreground.save(), weather:snow?'snow':'rain', eyeMode, lightning:$('#bolt').checked,
    realism:+realism.value, variation:+variation.value, wet:+wet.value,
    roadWidth:+roadWidth.value, coherence:+coherence.value, settings:sliders.map(s=>+s.value)
  };
}

function applyWeatherProfile(data){
  const valid=(v,control)=>Number.isFinite(v)&&v>=+control.min&&v<=+control.max;
  if(!data || !validLayer(data.layer) || (data.physics!==undefined&&typeof data.physics!=='boolean') || (data.shake!==undefined&&!valid(data.shake,shake)) || (data.finish!==undefined&&typeof data.finish!=='boolean') || typeof (data.maskEnabled??true)!=='boolean' || !foreground.valid(data.foreground??[]) || data.version!==1 || !['rain','snow'].includes(data.weather) ||
     typeof data.eyeMode!=='boolean' || typeof data.lightning!=='boolean' ||
     !valid(data.coherence??0,coherence) || !valid(data.realism,realism) || !valid(data.variation,variation) ||
     !valid(data.cover??0,cover) || !valid(data.wet,wet) || !valid(data.roadWidth,roadWidth) ||
     !Array.isArray(data.settings) || data.settings.length!==sliders.length ||
     !data.settings.every((value,i)=>valid(value,sliders[i]))){
    throw new Error('この設定ファイルは読み込めません。');
  }
  foreground.load(data.foreground??[],data.maskEnabled??true);
  preset(data.weather==='snow');

  sliders.forEach((control,i)=>{
    control.value=data.settings[i];
    control.parentNode.querySelector('output').value=control.value;
  });
  setLayer(data.layer);
  $('#physics').checked=data.physics===true;
  $('#finish').checked=data.finish!==false;
  $('#bolt').checked=data.lightning;
  realism.value=data.realism;
  $('#level').value=realism.value+'%';
  variation.value=data.variation;
  $('#variationValue').value=variation.value+'%';
  setCoherence(data.coherence??0);
  shake.value=data.shake??0;
  $('#shakeValue').value=shake.value+'%';
  cover.value=data.cover??0;
  wet.value=data.wet;
  roadWidth.value=data.roadWidth;
  original=false;
  $('#compare').textContent='原画を見る';
  selectView(data.eyeMode);
  roadSettings();
}

$('#saveProfile').onclick=()=>{
  const file=new Blob([JSON.stringify(weatherProfile(),null,2)],{type:'application/json'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download=snow?'snow-settings.json':'rain-settings.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
async function loadProfileFile(file){
  const msg=$('#msg');
  try{
    if(file.size>16*1024*1024)throw new Error('設定ファイルのサイズが大きすぎます。');
    const data=JSON.parse(await file.text());
    applyWeatherProfile(data);
    historyCommit();
    msg.textContent='気象設定を読み込みました。';
  }catch{
    msg.textContent='Rain Studio の設定 JSON を選んでください。';
  }
}
$('#loadProfile').onchange=async event=>{
  const file=event.target.files[0];
  if(!file)return;
  try{await loadProfileFile(file)}finally{event.target.value=''}
};
// Start the undo history once the profile helpers above exist.
if(typeof editHistory!=='undefined'){
  editHistory.ready=true;
  historyCommit();
}
