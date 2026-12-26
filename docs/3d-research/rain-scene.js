// Convert axis-aligned scene meshes to conservative wind-grid bounds.
// Each mesh contains world-space triangle vertices, with optional translation.
function rainSceneBoxes(meshes) {
  return meshes.map((mesh, index) => {
    if (!mesh.positions || mesh.positions.length < 9 || mesh.positions.length % 9) {
      throw new Error(`Scene mesh ${index} needs complete triangle positions`);
    }
    const t = mesh.translation || [0, 0, 0];
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i++) {
      const axis = i % 3, value = mesh.positions[i] + t[axis];
      if (!Number.isFinite(value)) throw new Error(`Invalid vertex in scene mesh ${index}`);
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
    if (min.some((v, axis) => v >= max[axis])) throw new Error(`Scene mesh ${index} has zero extent`);
    return {min, max};
  });
}
if (typeof module !== 'undefined') module.exports = {rainSceneBoxes};

// Optional geometric ground classification. This is a height-band heuristic,
// not semantic recognition: the caller must choose a world-space ground level.
function rainClassifyGround(meshes, {level=0,tolerance=.3,minUp=.7}={}) {
  if(!Number.isFinite(level)||!Number.isFinite(tolerance)||tolerance<0||
     !Number.isFinite(minUp)||minUp<0||minUp>1)throw new Error('Invalid ground classification settings');
  const ground=[],obstacles=[];
  for(const mesh of meshes){
    const p=mesh.positions,t=mesh.translation||[0,0,0];
    if(!p||!p.length||p.length%9||t.length!==3||!Array.from(t).every(Number.isFinite))
      throw new Error('Invalid scene triangles');
    if(mesh.colors&&mesh.colors.length!==p.length)throw new Error('Scene colors must match positions');
    if((mesh.uvs||mesh.texture)&&(!mesh.uvs||!mesh.texture||mesh.uvs.length!==p.length/3*2))
      throw new Error('Scene texture needs matching UV coordinates');
    const rest=[],colors=[],uvs=[];
    for(let i=0;i<p.length;i+=9){
      const v=Array.from({length:9},(_,j)=>p[i+j]+t[j%3]);
      if(!v.every(Number.isFinite))throw new Error('Invalid scene vertex');
      const a=[v[3]-v[0],v[4]-v[1],v[5]-v[2]],b=[v[6]-v[0],v[7]-v[1],v[8]-v[2]];
      const n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      const length=Math.hypot(...n);
      const isGround=length>1e-12&&Math.abs(n[1])/length>=minUp&&
        [v[1],v[4],v[7]].every(y=>Math.abs(y-level)<=tolerance);
      if(isGround)ground.push(...v);
      else {rest.push(...v);if(mesh.colors)colors.push(...mesh.colors.slice(i,i+9));
        if(mesh.uvs)uvs.push(...mesh.uvs.slice(i/3*2,i/3*2+6));}
    }
    if(rest.length){const item={positions:rest,acousticMaterial:mesh.acousticMaterial};if(mesh.colors)item.colors=colors;
      if(mesh.uvs){item.uvs=uvs;item.texture=mesh.texture;if(mesh.textureWrap)item.textureWrap=mesh.textureWrap;
        if(mesh.normalTexture)item.normalTexture=mesh.normalTexture;if(mesh.armTexture)item.armTexture=mesh.armTexture;}obstacles.push(item);}
  }
  return {ground:ground.length?{positions:ground}:null,obstacles};
}
if(typeof module!=='undefined')module.exports.rainClassifyGround=rainClassifyGround;

// Rasterize a triangulated height field at cell centres. Returns NaN outside
// the mesh so missing ground never silently becomes a puddle.
function rainGroundHeights(positions, width, height, bounds) {
  if (!positions || positions.length % 9 || !positions.length || width < 1 || height < 1 ||
      !bounds || bounds.length !== 4 || bounds[2] <= bounds[0] || bounds[3] <= bounds[1])
    throw new Error('Invalid ground mesh or grid');
  const out = new Float32Array(width * height).fill(NaN);
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.slice(i, i + 9);
    if (![ax, ay, az, bx, by, bz, cx, cy, cz].every(Number.isFinite)) throw new Error('Invalid ground vertex');
    const det = (bz-cz)*(ax-cx)+(cx-bx)*(az-cz);
    if (Math.abs(det) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor((Math.min(ax,bx,cx)-bounds[0])*width/(bounds[2]-bounds[0])));
    const x1 = Math.min(width-1, Math.floor((Math.max(ax,bx,cx)-bounds[0])*width/(bounds[2]-bounds[0])));
    const z0 = Math.max(0, Math.floor((Math.min(az,bz,cz)-bounds[1])*height/(bounds[3]-bounds[1])));
    const z1 = Math.min(height-1, Math.floor((Math.max(az,bz,cz)-bounds[1])*height/(bounds[3]-bounds[1])));
    for(let z=z0;z<=z1;z++) for(let x=x0;x<=x1;x++) {
      const px=bounds[0]+(x+.5)*(bounds[2]-bounds[0])/width;
      const pz=bounds[1]+(z+.5)*(bounds[3]-bounds[1])/height;
      const a=((bz-cz)*(px-cx)+(cx-bx)*(pz-cz))/det;
      const b=((cz-az)*(px-cx)+(ax-cx)*(pz-cz))/det;
      const c=1-a-b;
      if(a>=-1e-7 && b>=-1e-7 && c>=-1e-7) {
        const y=a*ay+b*by+c*cy, index=z*width+x;
        if (!Number.isFinite(out[index]) || y>out[index]) out[index]=y;
      }
    }
  }
  return out;
}
if (typeof module !== 'undefined') module.exports.rainGroundHeights = rainGroundHeights;
// Fill depressions up to the lowest open boundary using a priority flood.
// NaN cells are open boundaries. Returned depths are metres.
function rainGroundDepressions(heights, width, height, maxDepth = .032) {
  if (heights.length !== width * height || width < 1 || height < 1 || !Number.isFinite(maxDepth) || maxDepth < 0) throw new Error('Invalid height field');
  const seen = new Uint8Array(heights.length), depth = new Float32Array(heights.length), heap = [];
  function push(item) {
    heap.push(item); let i=heap.length-1;
    while(i>0){const p=(i-1)>>1;if(heap[p][0]<=item[0])break;heap[i]=heap[p];i=p;}heap[i]=item;
  }
  function pop() {
    const first=heap[0], last=heap.pop();
    if(heap.length){let i=0;while(2*i+1<heap.length){let c=2*i+1;if(c+1<heap.length&&heap[c+1][0]<heap[c][0])c++;if(heap[c][0]>=last[0])break;heap[i]=heap[c];i=c;}heap[i]=last;}return first;
  }
  const dirs=[[1,0],[-1,0],[0,1],[0,-1]];
  for(let z=0;z<height;z++)for(let x=0;x<width;x++){
    const i=z*width+x;if(!Number.isFinite(heights[i]))continue;
    if(x===0||z===0||x===width-1||z===height-1||dirs.some(([dx,dz])=>!Number.isFinite(heights[(z+dz)*width+x+dx]))) {seen[i]=1;push([heights[i],i]);}
  }
  while(heap.length){const [level,i]=pop(),x=i%width,z=Math.floor(i/width);
    for(const [dx,dz] of dirs){const xx=x+dx,zz=z+dz;if(xx<0||xx>=width||zz<0||zz>=height)continue;const j=zz*width+xx;if(seen[j]||!Number.isFinite(heights[j]))continue;seen[j]=1;depth[j]=Math.min(maxDepth,Math.max(0,level-heights[j]));push([Math.max(level,heights[j]),j]);}
  }
  return depth;
}
if (typeof module !== 'undefined') module.exports.rainGroundDepressions = rainGroundDepressions;
// Conservative triangle-cell intersection using separating axes.
// This produces surface candidates; it does not fill closed interiors.
function rainSurfaceCells(meshes, origin, spacing, dims) {
  const cells=new Set();
  for (const mesh of meshes) {
    if (!mesh.positions || mesh.positions.length%9) throw new Error('Invalid triangles');
    const t=mesh.translation||[0,0,0];
    for(let i=0;i<mesh.positions.length;i+=9){
      const tri=Array.from({length:3},(_,v)=>[0,1,2].map(k=>mesh.positions[i+3*v+k]+t[k]));
      const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
      for(let j=0;j<9;j++){const k=j%3,v=mesh.positions[i+j]+t[k];if(!Number.isFinite(v))throw new Error('Invalid vertex');lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v);}
      const a=lo.map((v,k)=>Math.max(0,Math.floor((v-origin[k])/spacing[k])));
      const b=hi.map((v,k)=>Math.min(dims[k]-1,Math.max(a[k],Math.ceil((v-origin[k])/spacing[k])-1)));
      for(let z=a[2];z<=b[2];z++)for(let y=a[1];y<=b[1];y++)for(let x=a[0];x<=b[0];x++){
        const center=[x,y,z].map((q,k)=>origin[k]+(q+.5)*spacing[k]);
        const v=tri.map(p=>p.map((q,k)=>q-center[k]));
        const sub=(a,b)=>a.map((q,k)=>q-b[k]);
        const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
        const edges=[sub(v[1],v[0]),sub(v[2],v[1]),sub(v[0],v[2])];
        const axes=[[1,0,0],[0,1,0],[0,0,1],cross(edges[0],edges[1])];
        for(const e of edges)for(const basis of [[1,0,0],[0,1,0],[0,0,1]])axes.push(cross(e,basis));
        const separated=axes.some(axis=>{const p=v.map(q=>q.reduce((sum,c,k)=>sum+c*axis[k],0));const r=axis.reduce((sum,c,k)=>sum+Math.abs(c)*spacing[k]*.5,0);return Math.min(...p)>r+1e-9||Math.max(...p)<-r-1e-9;});
        if(!separated)cells.add(`${x},${y},${z}`);
      }
    }
  }
  return [...cells].map(s=>s.split(',').map(Number));
}
if (typeof module !== 'undefined') module.exports.rainSurfaceCells=rainSurfaceCells;
// Fill cells unreachable from the domain boundary. Open meshes remain open.
function rainFillSolid(surface, dims) {
  if(dims.length!==3 || dims.some(x=>!Number.isInteger(x)||x<1))throw new Error('Invalid grid');
  const [nx,ny,nz]=dims,N=nx*ny*nz,solid=new Uint8Array(N),outside=new Uint8Array(N),queue=new Int32Array(N);
  const index=(x,y,z)=>x+nx*(y+ny*z);
  for(const p of surface){if(p.length!==3||p.some((v,k)=>!Number.isInteger(v)||v<0||v>=dims[k]))throw new Error('Invalid cell');solid[index(...p)]=1;}
  let head=0,tail=0;
  function visit(x,y,z){const i=index(x,y,z);if(!solid[i]&&!outside[i]){outside[i]=1;queue[tail++]=i;}}
  for(let z=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)if(!x||!y||!z||x===nx-1||y===ny-1||z===nz-1)visit(x,y,z);
  while(head<tail){const i=queue[head++],x=i%nx,y=Math.floor(i/nx)%ny,z=Math.floor(i/(nx*ny));
    if(x)visit(x-1,y,z);if(x+1<nx)visit(x+1,y,z);if(y)visit(x,y-1,z);if(y+1<ny)visit(x,y+1,z);if(z)visit(x,y,z-1);if(z+1<nz)visit(x,y,z+1);
  }
  return Uint8Array.from(outside,v=>1-v);
}
if(typeof module!=='undefined')module.exports.rainFillSolid=rainFillSolid;
// Merge occupied cells into X-runs to keep shader boundary expressions small.
function rainCellsToBoxes(cells,origin,spacing,dims){
  if(cells.length!==dims[0]*dims[1]*dims[2])throw new Error('Grid size mismatch');
  const boxes=[];
  for(let z=0;z<dims[2];z++)for(let y=0;y<dims[1];y++){
    let x=0;while(x<dims[0]){
      const at=k=>cells[k+dims[0]*(y+dims[1]*z)];
      if(!at(x)){x++;continue;}const start=x;while(x<dims[0]&&at(x))x++;
      boxes.push({min:[origin[0]+start*spacing[0],origin[1]+y*spacing[1],origin[2]+z*spacing[2]],max:[origin[0]+x*spacing[0],origin[1]+(y+1)*spacing[1],origin[2]+(z+1)*spacing[2]]});
    }
  }
  // Greedily merge boxes sharing all other extents, preserving occupancy.
  for (const axis of [1,2]) {
    boxes.sort((a,b)=>{
      for(let k=0;k<3;k++)if(k!==axis){let v=a.min[k]-b.min[k]||a.max[k]-b.max[k];if(v)return v;}
      return a.min[axis]-b.min[axis];
    });
    const merged=[];
    for(const b of boxes){const a=merged[merged.length-1];
      if(a&&a.max[axis]===b.min[axis]&&[0,1,2].every(k=>k===axis||(a.min[k]===b.min[k]&&a.max[k]===b.max[k])))a.max[axis]=b.max[axis];
      else merged.push(b);
    }
    boxes.splice(0,boxes.length,...merged);
  }
  return boxes;
}
if(typeof module!=='undefined')module.exports.rainCellsToBoxes=rainCellsToBoxes;
// Centre classification for closed triangle meshes. Intersections sharing an
// edge are merged before parity is evaluated. Units are world coordinates.
function rainSolidCenters(meshes,origin,spacing,dims){
 const [nx,ny,nz]=dims,out=new Uint8Array(nx*ny*nz);
 for(const mesh of meshes){
  const p=mesh.positions,t=mesh.translation||[0,0,0];if(!p||p.length%9)throw new Error('Invalid triangles');
  for(let z=0;z<nz;z++)for(let y=0;y<ny;y++){
   const py=origin[1]+(y+.500001)*spacing[1],pz=origin[2]+(z+.500003)*spacing[2],hits=[];
   for(let i=0;i<p.length;i+=9){
    const ax=p[i]+t[0],ay=p[i+1]+t[1],az=p[i+2]+t[2],bx=p[i+3]+t[0],by=p[i+4]+t[1],bz=p[i+5]+t[2],cx=p[i+6]+t[0],cy=p[i+7]+t[1],cz=p[i+8]+t[2];
    const det=(bz-cz)*(ay-cy)+(cy-by)*(az-cz);if(Math.abs(det)<1e-12)continue;
    const a=((bz-cz)*(py-cy)+(cy-by)*(pz-cz))/det,b=((cz-az)*(py-cy)+(ay-cy)*(pz-cz))/det,c=1-a-b;
    if(a>=-1e-9&&b>=-1e-9&&c>=-1e-9)hits.push(a*ax+b*bx+c*cx);
   }
   hits.sort((a,b)=>a-b);const unique=hits.filter((v,i)=>i===0||Math.abs(v-hits[i-1])>1e-7);
   for(let x=0;x<nx;x++){const px=origin[0]+(x+.5)*spacing[0];let parity=0;for(const h of unique)if(h>px)parity^=1;if(parity)out[x+nx*(y+ny*z)]=1;}
  }
 }
 return out;
}
if(typeof module!=='undefined')module.exports.rainSolidCenters=rainSolidCenters;
// Pack binary occupancy into 32-bit words. Bit i corresponds to linear cell i.
function rainPackOccupancy(cells){
  const words=new Uint32Array(Math.ceil(cells.length/32));
  for(let i=0;i<cells.length;i++)if(cells[i])words[i>>>5]|=(1<<(i&31));
  return words;
}
if(typeof module!=='undefined')module.exports.rainPackOccupancy=rainPackOccupancy;
