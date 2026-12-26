// Run with node. A shallow triangulated basin and a building arrive together.
const assert=require('node:assert/strict');
const {rainClassifyGround,rainGroundHeights,rainGroundDepressions}=require('./rain-scene.js');
const positions=[];
const vertex=(x,z)=>[x,(x===0||z===0||x===4||z===4)?.02:0,z];
for(let z=0;z<4;z++)for(let x=0;x<4;x++){
  positions.push(...vertex(x,z),...vertex(x+1,z),...vertex(x+1,z+1));
  positions.push(...vertex(x,z),...vertex(x+1,z+1),...vertex(x,z+1));
}
// Roof and wall must remain obstacles; winding of the ground is immaterial.
positions.push(0,2,0, 4,2,0, 0,2,4, 0,0,0, 0,2,0, 4,0,0);
const colors=positions.map((_,i)=>(i%3)/2);
const uvs=Array.from({length:positions.length/3*2},(_,i)=>(i%2));
const result=rainClassifyGround([{positions,colors,uvs,texture:'test',translation:[-2,0,1]}]);
assert.equal(result.ground.positions.length,32*9);
assert.equal(result.obstacles.length,1);
assert.equal(result.obstacles[0].positions.length,18);
assert.equal(result.obstacles[0].colors.length,18);
assert.equal(result.obstacles[0].uvs.length,12);
assert.equal(result.obstacles[0].texture,'test');
const heights=rainGroundHeights(result.ground.positions,40,40,[-2,1,2,5]);
const depths=rainGroundDepressions(heights,40,40);
assert(depths[20+20*40]>.015);
assert.equal(depths[0],0);
assert.throws(()=>rainClassifyGround([{positions:[0,NaN,0,1,0,0,0,0,1]}]));
console.log({groundTriangles:result.ground.positions.length/9,
  obstacleTriangles:result.obstacles[0].positions.length/9,centerDepth:depths[20+20*40]});
