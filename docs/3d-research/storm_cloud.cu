// Grid coordinates, y up. Velocity in cells per step.
#ifndef PAD
#define PAD 0
#endif
#ifndef THROUGH
#define THROUGH 0
#endif
#define X (160+2*PAD)
#define Y 112
#define Z (96+2*PAD)
#ifndef ANELASTIC
#define ANELASTIC 0
__device__ float rho0(int y){return 1.f;}
#endif
__device__ float faceR(int y){return .5f*(rho0(y)+rho0(y+1));}
#define N (X*Y*Z)
#define S (X*Y)
#define GRID int i=blockIdx.x*blockDim.x+threadIdx.x;if(i>=N)return;int x=i%X,y=i/X%Y,z=i/S;
#define NEIGH int l=x?i-1:i,r=x<X-1?i+1:i,b=y?i-X:i,t=y<Y-1?i+X:i,f=z?i-S:i,h=z<Z-1?i+S:i;
__device__ float sat(float v){return fminf(1,fmaxf(0,v));}
__device__ float mix(float a,float b,float u){return a+(b-a)*u;}
__device__ float4 mix(float4 a,float4 b,float u){
 return make_float4(mix(a.x,b.x,u),mix(a.y,b.y,u),mix(a.z,b.z,u),mix(a.w,b.w,u));
}
template<class T> __device__ T tri(const T* a,float x,float y,float z){
 x=fminf(X-1.001f,fmaxf(0,x));y=fminf(Y-1.001f,fmaxf(0,y));z=fminf(Z-1.001f,fmaxf(0,z));
 int i=int(x)+X*int(y)+S*int(z);x-=int(x);y-=int(y);z-=int(z);
 #define PL(j) mix(mix(a[j],a[j+1],x),mix(a[j+X],a[j+X+1],x),y)
 return mix(PL(i),PL(i+S),z);
}
__device__ float sq(float x){return x*x;}

// Each component stores liquid mass at a radius node (micrometres).
__device__ float4 grow(float4 m,float excess,float cap,float* exchange){
 const float R[4]={3,7,13,22};
 float old[4]={m.x,m.y,m.z,m.w},target[4]={};
 float dr2=180*excess/fmaxf(cap,.12f);
 for(int j=0;j<4;j++){
    if(old[j]<=0)continue;
    float r2=fminf(484,fmaxf(0,R[j]*R[j]+dr2));
    float v=r2*sqrtf(r2),count=old[j]/(R[j]*R[j]*R[j]);
    if(v<=27){target[0]+=count*v;continue;}
    int k=v<343?0:(v<2197?1:2);
    float a=R[k]*R[k]*R[k],b=R[k+1]*R[k+1]*R[k+1];
    float f=sat((v-a)/(b-a));
    target[k]+=count*a*(1-f);
    target[k+1]+=count*b*f;
 }
 // Activate nuclei only above saturation; bound total water uptake.
 target[0]+=fmaxf(0,excess)*.24f;
 float total=target[0]+target[1]+target[2]+target[3];
 float before=m.x+m.y+m.z+m.w;
 float lambda=fminf(1,.72f*fabsf(excess)/fmaxf(1.e-12f,fabsf(total-before)));
 float4 result=mix(m,make_float4(target[0],target[1],target[2],target[3]),lambda);
 *exchange=result.x+result.y+result.z+result.w-before;
 return result;
}
extern "C" __global__ void evolve(float4* v,float4* q,float4* V,float4* Q,float* noise,float time,float latent,float wind,float storm,float4* bins,float4* result,float* reserve,float4* loading,float2* profile,float forcing,float* origin,float* nextOrigin,float4* parcels,float4* updated,float4* env,float feedback,int unified,float4* audit,int fv,float* stress,float* rainLoad,float4* terms,float damping,float loadFactor){
 GRID
 float4 u=v[i];
 float a=x-u.x,d=y-u.y,e=z-u.z;
 float4 w=tri(v,a,d,e),m=fv?q[i]:tri(q,a,d,e);
 float vaporIn=m.y,liquidIn=m.z;
 // Perturbation temperature, vapor, condensate, advected texture.
 float n=tri(noise,x,10+.25f*time,z);
 float feed;
 if(reserve){
    // Stationary warm patch, with no prescribed pulse times or updraft centers.
    float R=reserve[x+X*z];
    float patch=sat(1-sq((x-PAD-.44f*160)/(.27f*160))-sq((z-.5f*Z)/(.38f*96)));
    float ground=noise[x+X*7+S*z]-.75f*noise[x+X*26+S*z];
    feed=forcing*.34f*patch*expf(-sq((y-5)/4));
    m.x=mix(m.x,(.21f+1.05f*R)*(1.f+.38f*tanhf(ground)+.13f*patch),feed);
    m.y=mix(m.y,.91f+.10f*R+.025f*tanhf(ground),feed);
 }else{
    float src=expf(-sq((x-69-PAD+5*sinf(time*.041f))/23)-sq((z-48-PAD)/17)-sq((y-6)/5));
    if(storm>0){
       src=fmaxf(src,.34f*expf(-sq((x-78-PAD)/35)-sq((z-48-PAD)/26)-sq((y-6)/4)));
    }
    if(storm>0)src=sat((src-.046f)*1.13f);
    feed=forcing*sat(src*(.42f+.19f*n+.14f*sinf(time*.13f+x*.32f)));
    m.x=mix(m.x,.78f+.16f*n,feed);
    m.y=mix(m.y,.875f+.063f*n,feed);
    if(storm>0){
       m.y=mix(m.y,.94f+.024f*n,feed);
       m.x=mix(m.x,.27f+.72f*expf(-sq((x-75-PAD)/23)-sq((z-45-PAD)/16))+.21f*sinf(x*.19f+.55f*sinf(time*.03f))*cosf(z*.22f)+.13f*n,feed*.76f);
    }
 }
 m.w=mix(m.w,n,feed);
 float vaporFeed=m.y-vaporIn;
 float cap=.98f*expf(.23f*m.x-.022f*y);
 float change=fmaxf(-m.z,.38f*(m.y-cap));
 float4 mass;
 if(unified){change=0;mass=fv?bins[i]:tri(bins,a,d,e);}
 else if(bins){
    mass=grow(tri(bins,a,d,e),m.y-cap,cap,&change);
    m.z=mass.x+mass.y+mass.z+mass.w;
 }else m.z+=change;
 m.y-=change;
 m.x=m.x*.994f+latent*change-w.y*(.004f+.075f*sat((y-64)/13.f));
 float fade=sat((THROUGH?fminf(z,Z-1-z):fminf(fminf(x,X-1-x),fminf(z,Z-1-z)))*.12f)*sat((Y-1-y)*.12f);
 if(bins && !unified)result[i]=make_float4(mass.x*fade,mass.y*fade,mass.z*fade,mass.w*fade);
 m.x*=fade;m.y*=fade;m.z*=fade;
 w.x=mix(w.x,wind*(.2f+y*.012f),.028f)+.014f*noise[i];
 float buoyancy=.053f*m.x;
 float B=profile?profile[y].y:0;
 if(parcels){
    // Dry potential temperature, vapor mixing ratio, virtual buoyancy, fallout.
    float4 h=fv?parcels[i]:tri(parcels,a,d,e),ref=env[y];
    float theta=mix(h.x,env[0].x+2.f*m.x,feed);
    float rv=mix(h.y,env[0].y*sat(m.y/.97f),feed);
    float feedHeat=(theta-h.x)*ref.z*1004.f;
    theta=mix(ref.x,theta,fade);
    rv=mix(ref.y,rv,fade);
    float scale=env[0].y;
    if(unified)rv=m.y*scale;
    float initial=rv,liquid=m.z,dry=theta*ref.z,dm=0;
    float theta0=theta;
    float floorMass=unified?-liquid*scale:0;
    // Pseudoadiabatic adjustment: solve rv-dm=rs(Tdry+Lv/cp*dm,p).
    for(int it=0;it<4;it++){
        float T=dry+2490.f*dm;
        float es=fminf(.9f*ref.w,611.2f*expf(17.67f*(T-273.15f)/(T-29.65f)));
        float rs=.622f*es/(ref.w-es);
        if(!it && rv<=rs && floorMass==0)break;
        float slope=rs*ref.w/(ref.w-es)*17.67f*243.5f/sq(T-29.65f);
        dm=fminf(rv,fmaxf(floorMass,dm+(rv-dm-rs)/(1+2490.f*slope)));
    }
    theta+=2490.f*dm/ref.z;
    rv-=dm;
    if(unified){
       change=dm/scale;
       m.y=rv/scale;
       m.z=fmaxf(0,liquid+change);
       m.x+=latent*change;
       buoyancy=.053f*m.x;
       // Growth only proposes a size distribution. The parcel sets total mass.
       float ignored;
       float4 g=grow(mass,change,fmaxf(.001f,m.y),&ignored);
       float sum=g.x+g.y+g.z+g.w;
       float f=m.z/fmaxf(1e-15f,sum);
       result[i]=sum>1e-15f?make_float4(g.x*f,g.y*f,g.z*f,g.w*f):make_float4(m.z,0,0,0);
       if(audit){
           audit[N+i]=make_float4(scale*vaporFeed,feedHeat,
                                   scale*(vaporIn+vaporFeed+liquidIn)*(1-fade),(theta0-h.x)*ref.z*1004.f-feedHeat);
           float4 r=result[i];
           float dq=(m.y*scale-initial);
           audit[i]=make_float4(dq+scale*((r.x+r.y+r.z+r.w)-liquid),
               1004.f*((theta-theta0)*ref.z+2490.f*dq),dm,scale*liquidIn*(1-fade));
       }
    }
    float tv=theta*(1+rv/.622f)/(1+rv);
    float tv0=ref.x*(1+ref.y/.622f)/(1+ref.y);
    B=9.81f*(tv/tv0-1);
    updated[i]=make_float4(theta,rv,B,dm);
    if(profile)B=mix(profile[y].y,B,feedback);
 }
 if(profile){
    // Blend (rather than add twice) parcel and local latent buoyancy.
    nextOrigin[i]=mix(.998f*tri(origin,a,d,e),1.f,feed)*fade;
    float fraction=sat(nextOrigin[i])*sat((m.y+m.z)/fmaxf(.1f,cap));
    buoyancy=mix(buoyancy,.18f*B,(.12f+.43f*sat((y-7)/18.f))*fraction);
 }
 float cloud=-.026f*loadFactor*m.z;
 float solid=loading?-.026f*loadFactor*(loading[i].x+loading[i].y):0;
 if(terms)terms[i]=make_float4(w.y,buoyancy,cloud,solid);
 w.y=w.y*damping+buoyancy+cloud+solid;
 if(stress)w.y+=stress[i];
 if(rainLoad)w.y-=.026f*loadFactor*rainLoad[i];
 w.z=w.z*.98f+.014f*tri(noise,x+17,y,z+7);
 w.x*=fade;w.y*=fade*sat(y*.25f);w.z*=fade;
 // Matched normal speeds give zero net air flux on each horizontal layer.
 if(THROUGH)w.x=mix(wind*(.2f+y*.012f),w.x,sat(fminf(x,X-1-x)/6.f));
 V[i]=w;Q[i]=m;
}
// Solve Poisson for a pressure impulse on mass flux, then restore velocities.
extern "C" __global__ void mass_faces(float4* v,int inverse){
 GRID
 float a=rho0(y),b=faceR(y);
 if(inverse){a=1/a;b=1/b;}
 v[i].x*=a;v[i].z*=a;v[i].y*=b;
}
extern "C" __global__ void mass_children(int* ids,float4* m,int count,int inverse){
 int j=blockIdx.x*blockDim.x+threadIdx.x;
 if(j>=count)return;
 int y=ids[j/8]/X%Y;
 float a=rho0(y),b=(j&2)?faceR(y):a;
 if(inverse){a=1/a;b=1/b;}
 m[j].x*=b;m[j].y*=b;m[j].z*=a;m[j].w*=a;
}
extern "C" __global__ void divergence(float4* v,float* rhs){
 GRID NEIGH
 rhs[i]=v[i].x-v[THROUGH&&!x?i+X-1:l].x+v[i].y-v[b].y+v[i].z-v[f].z;
}
extern "C" __global__ void jacobi(float* p,float* next,float* rhs){
 GRID NEIGH
 next[i]=(p[l]+p[r]+p[b]+p[t]+p[f]+p[h]-rhs[i])/6;
}
extern "C" __global__ void project(float4* v,float* p){
 GRID NEIGH
 if(!THROUGH||x<X-1)v[i].x=((THROUGH||x)&&x<X-1)?v[i].x-(p[r]-p[i]):0;
 v[i].y=(y&&y<Y-1)?v[i].y-(p[t]-p[i]):0;
 v[i].z=(z&&z<Z-1)?v[i].z-(p[h]-p[i]):0;
}
extern "C" __global__ void shade(float4* q,float* rho,float* sun){
 GRID
 float tau=0;
 for(float k=1;k<92;k*=1.24f){
    if(x-.86f*k<0||y+.49f*k>=Y-1||z+.24f*k>=Z-1)break;
    tau+=tri(rho,x-.86f*k,y+.49f*k,z+.24f*k)*(.24f*k+.04f);
 }
 sun[i]=expf(-tau)+.33f*expf(-tau*.22f);
}

// Cell-centred two-level mesh. A slot stores eight children, x bit first.
// Missing children use the previous coarse solution as boundary data.
__device__ float4 child(int* slots,float4* a,float4* coarse,int x,int y,int z){
 int i=x/2+X*(y/2)+S*(z/2),j=slots[i];
 if(j<0 && !coarse)return make_float4(0,0,0,0);
 if(j<0)return tri(coarse,.5f*x-.25f,.5f*y-.25f,.5f*z-.25f);
 return a[8*j+(x&1)+2*(y&1)+4*(z&1)];
}
__device__ float4 sample_child(int* slots,float4* a,float4* coarse,float x,float y,float z){
 x=fminf(2*X-1.001f,fmaxf(0,2*x+.5f));
 y=fminf(2*Y-1.001f,fmaxf(0,2*y+.5f));
 z=fminf(2*Z-1.001f,fmaxf(0,2*z+.5f));
 int i=int(x),j=int(y),k=int(z);
 x-=i;y-=j;z-=k;
 #define C(dx,dy,dz) child(slots,a,coarse,i+dx,j+dy,k+dz)
 #define ROW(dy,dz) mix(C(0,dy,dz),C(1,dy,dz),x)
 float4 result=mix(mix(ROW(0,0),ROW(1,0),y),mix(ROW(0,1),ROW(1,1),y),z);
 #undef ROW
 #undef C
 return result;
}
extern "C" __global__ void tag_edge(float4* q,float4* ice,float4* base,int* mask){
 GRID NEIGH
 float mass=q[i].z+ice[i].x;
 base[i]=make_float4(q[i].z,ice[i].x,q[i].x,q[i].y);
 float lo=mass,hi=mass;
 int nb[6]={l,r,b,t,f,h};
 for(int d=0;d<6;d++){
    float m=q[nb[d]].z+ice[nb[d]].x;
    lo=fminf(lo,m);hi=fmaxf(hi,m);
 }
 mask[i]=hi>.003f && lo<.105f && hi-lo>.003f;
}
extern "C" __global__ void refine(int* ids,int count,int* slots,float4* dst,
 int* oldslots,float4* old,float4* base,float4* prev,float4* v,int first,float latent,float4* prior,float4* motion,float4* thermal,float4* atmosphere){
 int tid=blockIdx.x*blockDim.x+threadIdx.x,j=tid/8,k=tid%8;
 if(j>=count)return;
 int i=ids[j];
 if(!k)slots[i]=j;
 float x=i%X+((k&1)?.25f:-.25f),y=i/X%Y+((k&2)?.25f:-.25f),z=i/S+((k&4)?.25f:-.25f);
 float4 p=tri(base,x,y,z),u=tri(v,x,y,z);
 // Subgrid vertical velocity relative to a horizontal neighborhood.
 float4 history=first?make_float4(0,0,0,0):sample_child(oldslots,prior,nullptr,x-u.x,y-u.y,z-u.z);
 float4 a=first?p:sample_child(oldslots,old,prev,x-u.x-history.z,y-u.y-history.x,z-u.z-history.w);
 // Blend resolved sources back in, including phase changes.
 a=mix(a,p,.12f);
 float cap=.98f*expf(.23f*a.z-.022f*y);
 // The parent already solved saturation; refine its signed exchange,
 // then restrict to the post-microphysics parent totals below.
 float dm=thermal?fminf(a.w,fmaxf(-a.x,tri(thermal,x,y,z).w/atmosphere[0].y)):fmaxf(-a.x,.38f*(a.w-cap));
 a.x+=dm;a.w-=dm;a.z+=latent*dm;
 float4 sum=a;
 #pragma unroll
 for(int d=1;d<8;d*=2){
    sum.x+=__shfl_xor_sync(__activemask(),sum.x,d,8);
    sum.y+=__shfl_xor_sync(__activemask(),sum.y,d,8);
    sum.z+=__shfl_xor_sync(__activemask(),sum.z,d,8);
    sum.w+=__shfl_xor_sync(__activemask(),sum.w,d,8);
 }
 float4 b=base[i];
 a.x=b.x*(sum.x>1e-10f?8*a.x/sum.x:1);
 a.y=b.y*(sum.y>1e-10f?8*a.y/sum.y:1);
 a.z+=b.z-.125f*sum.z;
 a.w=b.w*(sum.w>1e-10f?8*a.w/sum.w:1);
 dst[tid]=a;
 float4 env=mix(mix(tri(base,x-3,y,z),tri(base,x+3,y,z),.5f),
                mix(tri(base,x,y,z-3),tri(base,x,y,z+3),.5f),.5f);
 float buoyancy=.053f*(a.z-env.z)-.026f*(a.x+a.y-env.x-env.y);
 float dw=.94f*history.x+buoyancy;
 float lift=.93f*history.y+dw;
 motion[tid]=make_float4(dw,lift,.94f*history.z,.94f*history.w);
}


// Optical residual relative to coarse interpolation. Neutral outside the mesh.
extern "C" __global__ void detail(int* ids,int count,float4* fine,float4* base,float* ratios){
 int tid=blockIdx.x*blockDim.x+threadIdx.x,j=tid/8,k=tid%8;
 if(j>=count)return;
 int i=ids[j];
 float x=i%X+((k&1)?.25f:-.25f),y=i/X%Y+((k&2)?.25f:-.25f),z=i/S+((k&4)?.25f:-.25f);
 float4 a=fine[tid],b=tri(base,x,y,z);
 float r=(.003f+a.x+.84f*a.y)/(.003f+b.x+.84f*b.y);
 ratios[tid]=fminf(3,r*sqrtf(r));
}
__device__ float ratio_at(int* slots,float* ratios,int x,int y,int z){
 int j=slots[x/2+X*(y/2)+S*(z/2)];
 return j<0?1.f:ratios[8*j+(x&1)+2*(y&1)+4*(z&1)];
}
__device__ float detail_at(int* slots,float* ratios,float x,float y,float z){
 x=2*x+.5f;y=2*y+.5f;z=2*z+.5f;
 int i=int(x),j=int(y),k=int(z);
 x-=i;y-=j;z-=k;
 #define R(dx,dy,dz) ratio_at(slots,ratios,i+dx,j+dy,k+dz)
 #define LINE(dy,dz) mix(R(0,dy,dz),R(1,dy,dz),x)
 float d=mix(mix(LINE(0,0),LINE(1,0),y),mix(LINE(0,1),LINE(1,1),y),z);
 #undef LINE
 #undef R
 return d;
}
extern "C" __global__ void march(float* rho,float* sun,float* noise,float* skyLut,unsigned char* out,int W,int H,float angle,float tm,float* flash,float power,float storm,int* slots,float* ratios,float viewZ,float viewX){
 int i=blockIdx.x*blockDim.x+threadIdx.x;if(i>=W*H)return;
 int px=i%W,py=i/W;
 float u=(px-W*.5f)*126/H,v=(H*.5f-py)*126/H;
 float cs=cosf(angle),sn=sinf(angle);
 float *sky=skyLut+3*py;
 float glow=expf(-sq((u+104)/62)-sq((v+18)/40));
 float R=sky[0]+glow*.70f,G=sky[1]+glow*.34f,B=sky[2]+glow*.10f;
 if(storm>0){R*=.17f;G*=.22f;B*=.31f;}
 float tr=1,dr=0,dg=0,db=0;
 // Orthographic orbit, another stable sub-step per pixel to suppress slices.
 unsigned int seed=i*747796405u+2891336453u; seed=(seed^(seed>>16))*2246822519u;
 float jitter=(seed&65535)/65536.f;
 for(float s=-95+jitter*.72f;s<95&&tr>.003f;s+=.72f){
    float x=80+PAD+viewX+cs*u+sn*s,y=49+v+.085f*s,z=48+PAD+viewZ+cs*s-sn*u;
    if(x<=0||x>=X-1||y<=0||y>=Y-1||z<=0||z>=Z-1)continue;
    float den=tri(rho,x,y,z);
    if(den<.0001f)continue;
    float localSun=1;
    if(slots && den<1.6f){
       float detail=detail_at(slots,ratios,x,y,z);
       if(x>1 && y<Y-2 && z<Z-2){
          float shadow=detail_at(slots,ratios,x-.43f,y+.245f,z+.12f);
          localSun=expf(-.5f*fminf(den,.8f)*(shadow-1));
       }
       den*=mix(1.f,detail,sat((1.6f-den)*2));
    }
    // Fold coordinates continuously to avoid jumps at volume seams.
    float fine=tri(noise,fabsf(fmodf(x*3.1f-tm*.16f+318,318)-159),
                   fabsf(fmodf(y*3.1f-tm*.52f+444,222)-111),
                   fabsf(fmodf(z*3.1f,190)-95));
    if(storm>1){
       // Fine erosion at the liquid-air interface, not a uniform grain.
       den=fmaxf(0,den+.016f*fine*sat(den*14));
       fine*=.4f;
    }
    float alpha=-expm1f(-den*.78f*fmaxf(.08f,1+.45f*fine));
    float light=localSun*tri(sun,x,y,z)*fmaxf(.68f,1+.085f*fine);
    float m=tr*alpha,ambient=.04f+.22f*sat(y/90);
    if(storm>0){light*=.24f;ambient*=.44f;}
    if(storm>1){
       float top=sat((y-12)/48);
       ambient=.041f+.14f*top;
       light*=1.24f;
    }
    dr+=m*(ambient*.65f+1.65f*light);
    dg+=m*(ambient*.87f+1.09f*light);
    db+=m*(ambient*1.45f+.72f*light);
    if(storm>0){
       float lightning=power>0?tri(flash,x,y,z)*power:0;
    dr+=m*lightning;dg+=m*lightning*.91f;db+=m*lightning*.9f;
    }
    tr*=1-alpha;
 }
 float color[3]={tr*R+dr,tr*G+dg,tr*B+db};
 for(int j=0;j<3;j++)out[3*i+j]=255*sqrtf(1-expf(-color[j]*1.25f));
}

// x,y = ice and graupel mass, z,w = signed charge carried by each.
__device__ float capacity(float T,float4 ref,float scale){
 float e=fminf(.9f*ref.w,611.2f*expf(17.67f*(T-273.15f)/(T-29.65f)));
 return .622f*e/(ref.w-e)/scale;
}
// Compiled single hidden-layer ReLU, with analytic extrapolation outside training.
__device__ float local_net(const float2* net,float c){
 int j=min(127,max(0,(int)floorf(c+80)));
 float2 pair=net[j];
 return pair.x+pair.y*(c-(j-80));
}
__device__ float charge_factor(float c,const float2* net){
 if(net && c>=-80 && c<=48)return sat(local_net(net,c));
 return expf(-sq((c+16)/10));
}
__device__ float rain_capacity(float T,float4 ref,float scale,const float2* net){
 float c=T-273.15f;
 if(!net || c< -80 || c>48)return capacity(T,ref,scale);
 float e=fminf(.9f*ref.w,local_net(net,c));
 return .622f*e/(ref.w-e)/scale;
}
extern "C" __global__ void mixed(float4* v,float4* q,float4* ice,float4* next,float efficiency,float4* bins,float* rain,float2* profile,float4* thermal,float4* env,float2* wet,float* lost,const float2* net){
 GRID
 float4 u=v[i];
 float4 a=ice[i];
 float4 g=a;
 float drop=q[i].z;
 float temp=(profile?profile[y].x:25-.71f*y)+2*q[i].x;
 if(thermal)temp=thermal[i].x*env[y].z-273.15f;
 float cold=sat((-temp-4)/18);
 float freeze=drop*cold*.067f;
 float rime=fminf(drop-freeze,drop*(a.x+g.y)*cold*.68f);
 float melt=sat(temp*.04f);
 float iceMass=a.x+freeze;
 float convert=fminf(iceMass,.4f*rime);
 float gm=g.y+rime+convert;
 float im=iceMass-convert;
 q[i].z=drop-freeze-rime;
 if(bins && drop>0){
    float4 m=bins[i];float keep=q[i].z/drop;
    bins[i]=make_float4(m.x*keep,m.y*keep,m.z*keep,m.w*keep);
 }
 if(rain){
    // Warm-cloud autoconversion, in addition to meltwater.
    float warm=sat(temp*.2f);
    float liquid=q[i].z;
    float precip=.009f*warm*fmaxf(0,liquid-.055f);
    if(bins && precip>0){
       float4 a=bins[i];float keep=1-precip/liquid;
       bins[i]=make_float4(a.x*keep,a.y*keep,a.z*keep,a.w*keep);
    }
    q[i].z-=precip;
    rain[i]+=precip+melt*(gm+im);
 }else q[i].y+=melt*(gm+im);
 q[i].x+=.13f*(freeze+rime-melt*(gm+im));
 if(thermal)thermal[i].x+=333.f*env[0].y*(freeze+rime-melt*(gm+im))/env[y].z;
 // One non-inductive polarity regime. No charge source without liquid.
 float transfer=efficiency*im*gm*drop*.385f*charge_factor(temp,net);
 float fade=(1-melt)*sat((Y-1-y)*.125f);
 if(lost)lost[i]=(im+gm)*(1-melt)*(1-sat((Y-1-y)*.125f));
 float positive=a.z+transfer,negative=a.w-transfer;
 if(wet){
    // Charge follows the melted mass. Retain both polarities for discharge.
    wet[i].x+=positive*melt;wet[i].y+=negative*melt;
    positive*=1-melt;negative*=1-melt;
 }
 next[i]=make_float4(im*fade,gm*fade,positive,negative);
}
// Conservative split upwind flux. Charge persists on meltwater.
__device__ float flux(float vel,float a,float b){return fminf(1,fmaxf(-1,vel))*(vel>0?a:b);}
extern "C" __global__ void transport(float4* v,float4* a,float4* dest,int axis){
 GRID NEIGH
 int low=axis==0?l:axis==1?b:f,high=axis==0?r:axis==1?t:h;
 float lo=axis==0?v[low].x:axis==1?v[low].y:v[low].z;
 float hi=axis==0?v[i].x:axis==1?v[i].y:v[i].z;
 float4 m=a[i];
 for(int k=0;k<2;k++){
    float fall=axis==1?(k?.43f:.045f):0;
    float left=low==i?0:lo-fall,right=high==i&&!(THROUGH&&axis==0)?0:hi-fall;
    if(ANELASTIC && axis==1){
        left=fminf(1.f,fmaxf(-1.f,left))*fminf(1.f,rho0(y-1)/rho0(y));
        right=fminf(1.f,fmaxf(-1.f,right))*fminf(1.f,rho0(y+1)/rho0(y));
    }
    if(k)m.y+=flux(left,a[low].y,m.y)-flux(right,m.y,a[high].y);
    else m.x+=flux(left,a[low].x,m.x)-flux(right,m.x,a[high].x);
    if(k)m.w+=flux(left,a[low].w,m.w)-flux(right,m.w,a[high].w);
    else m.z+=flux(left,a[low].z,m.z)-flux(right,m.z,a[high].z);
 }
 dest[i]=m;
}

// Sparse shadow quadrature and one-dimensional ReLU network.
extern "C" __global__ void sparse(float* rho,float* sun,float* weights,int train){
 GRID
 float tau=0;
 const float bins[]={1,2.5f,5,9,15,24,38,60,92};
 for(int j=0;j<8;j++){
    float k=(bins[j]+bins[j+1])*.5f;
    if(x-.86f*k<0||y+.49f*k>=Y-1||z+.24f*k>=Z-1)break;
    tau+=tri(rho,x-.86f*k,y+.49f*k,z+.24f*k)*(bins[j+1]-bins[j]);
 }
 if(train==1){sun[i]=tau;return;}
 if(train==2){sun[i]=expf(-tau)+.33f*expf(-.22f*tau);return;}
 float out=weights[0];
 for(int j=0;j<12;j++)out+=weights[j+1]*fmaxf(0,1-tau/exp2f(j*.75f-3));
 sun[i]=fminf(1.33f,fmaxf(0,out));
}

// Residual features for pressure prediction. Same walls as jacobi.
#define AVG(g) ((g[l]+g[r]+g[b]+g[t]+g[f]+g[h])*(1.f/6))
extern "C" __global__ void residual(float* p,float* rhs,float* res){
 GRID NEIGH
 res[i]=AVG(p)-p[i]-rhs[i]*(1.f/6);
}
extern "C" __global__ void features(float* a,float* prev,float* netx,float coeff,float multiplier){
 GRID NEIGH
 prev[i]=multiplier*AVG(a)-prev[i]+coeff*netx[i];
}
extern "C" __global__ void predict(float* a,float* prev,float* netx,float* p,float coeff,float* model){
 GRID NEIGH
 float neth=AVG(a)-prev[i]+coeff*netx[i];
 float nety=neth;
 if(model){
   nety=model[0]*neth+model[1]*netx[i];
   #pragma unroll
   for(int j=0;j<4;j++){
      float netz=neth+model[2+j]*netx[i],bias=model[6+j];
      nety+=model[10+j]*(fmaxf(netz-bias,0)-fmaxf(-netz-bias,0));
   }
 }
 p[i]+=nety;
}
extern "C" __global__ void smooth(float* p,float* next,float* rhs){
 GRID NEIGH
 next[i]=.5f*(p[i]+AVG(p)-rhs[i]/6);
}

// Display only: smooth the base and erode tenuous filaments.
extern "C" __global__ void billows(float* rho,float* noise,float* out,float tm){
 GRID
 float k=tri(noise,x,y,z);
 float n=tri(noise, fabsf(fmodf(x*1.8f-tm*.07f+318,318)-159),
                    fabsf(fmodf(y*1.6f-tm*.15f+222,222)-111),z);
 float edge=sat((y-11+.8f*k)/5);
 float xx=x+1.26f*k,yy=y+.85f*n;
 float m=tri(rho,xx,yy,z+1.3f*n);
 float broad=0;
 for(int j=-2;j<=2;j++)
   broad+=tri(rho,x+j*3,y+3,z)*.2f;
 float base=expf(-sq((y-17)/6));
 m=fmaxf(m,base*broad*1.6f);
 float cut=.009f+.006f*n;
 edge*=sat((fminf(fminf(x,X-1-x),fminf(z,Z-1-z))-6)/20.f);
 out[i]=edge*2.1f*fmaxf(0,m-cut)*sat(m*17);
}

// Surface-area extinction. Suppress interpolation haze in subsaturated air.
extern "C" __global__ void optical(float4* q,float4* bins,float4* ice,float* rho,float4* thermal,float4* env){
 GRID
 float4 m=bins[i];
 float area=10*(m.x/3+m.y/7+m.z/13+m.w/22);
 float satvap=.98f*expf(.23f*q[i].x-.022f*y);
 if(thermal)satvap=capacity(thermal[i].x*env[y].z,env[y],env[0].y);
 float wet=sat((q[i].y/satvap-.77f)/.23f);
 float liquid=area*(.12f+.88f*wet*wet);
 if(thermal)liquid=liquid/(1+2.5f*liquid);
 float solid=.84f*ice[i].x+.018f*ice[i].y;
 rho[i]=(liquid+solid)*2.7f;
}
extern "C" __global__ void interface_density(float* rho,float* noise,float* out,float tm,int* slots,float4* motion,float edge){
 GRID
 float n=tri(noise,x,y,z);
 float m=tri(noise,fabsf(fmodf(2*x+318-tm*.08f,318)-159),
               fabsf(fmodf(2*y+444-tm*.28f,222)-111),z);
 float blur=(tri(rho,x-3,y,z)+tri(rho,x+3,y,z)+tri(rho,x,y,z-3)+tri(rho,x,y,z+3))*.25f;
 // Bounded optical displacement from the integrated velocity anomaly.
 float lift=0;
 if(slots){
    float4 h=sample_child(slots,motion,nullptr,x,y,z);
    lift=1.6f*tanhf(h.y);
 }
 float core=tri(rho,x+.87f*n,y+.53f*m-lift,z+.78f*m);
 float fade=sat((fminf(fminf(x,X-1-x),fminf(z,Z-1-z))-12)/20.f);
 float top=sat((y-57)/24);
 float coverage=sat((core+blur*.6f-.015f+.009f*m)*13);
 float d=core*mix(coverage*coverage,coverage,top);
 // Require lateral support in two directions for thin mid-level wisps.
 if(edge>0){
    float sx=tri(rho,x-2,y,z)+tri(rho,x+2,y,z);
    float sz=tri(rho,x,y,z-2)+tri(rho,x,y,z+2);
    float support=sat((sqrtf(sx*sz)+.16f*core-.03f)*4.5f);
    float weight=edge*(1-.8f*top)*sat((y-8)/10.f);
    d*=mix(1.f,support*support*(3-2*support),weight);
 }
 out[i]=fade*d*1.75f;
}

// Grid units. Store scalar diffusivity in the idle divergence buffer.
extern "C" __global__ void strain_k(float4* v,float* K,float cs){
 GRID NEIGH
 float xx=v[r].x-v[l].x, yy=v[t].y-v[b].y, zz=v[h].z-v[f].z;
 float xy=v[r].y-v[l].y+v[t].x-v[b].x;
 float xz=v[r].z-v[l].z+v[h].x-v[f].x;
 float yz=v[t].z-v[b].z+v[h].y-v[f].y;
 float norm=sqrtf(.5f*(sq(xx)+sq(yy)+sq(zz))+.25f*(sq(xy)+sq(xz)+sq(yz)));
 K[i]=fminf(.16f,cs*cs*norm/.7f);
}
// Diffuse vertical momentum on its staggered control volumes.
// Equal and opposite exchanges use a common face mass and viscosity.
extern "C" __global__ void vertical_stress(float4* v,float* K,float* out,float factor){
 GRID NEIGH
 int nb[6]={l,r,b,t,f,h};
 float dw=0;
 for(int k=0;k<6;k++){
    int j=nb[k],yy=j/X%Y;
    float nu=fminf(.16f,factor*.35f*(K[i]+K[j]));
    dw+=nu*fminf(1.f,faceR(yy)/faceR(y))*(v[j].y-v[i].y);
 }
 out[i]=dw;
}
__device__ void exchange4(float4& a,float4 center,float4 other,float k){
 a.x+=k*(other.x-center.x); a.y+=k*(other.y-center.y);
 a.z+=k*(other.z-center.z); a.w+=k*(other.w-center.w);
}
// Exchange sensible heat at a common face pressure, preserving sum(rho cp T).
extern "C" __global__ void mix_theta(float* K,float4* a,float4* out,float4* env){
 GRID NEIGH
 int nb[6]={l,r,b,t,f,h};
 float d=0;
 for(int k=0;k<6;k++){
    int j=nb[k],yy=j/X%Y;
    float w=.5f*(K[i]+K[j])*fminf(1.f,rho0(yy)/rho0(y));
    d+=w*.5f*(env[y].z+env[yy].z)*(a[j].x-a[i].x);
 }
 float4 c=a[i];c.x+=d/env[y].z;out[i]=c;
}
extern "C" __global__ void entrain(float* K,float4* q,float4* bins,float4* ice,
                                  float4* Q,float4* B,float4* I){
 GRID NEIGH
 int neighbors[6]={l,r,b,t,f,h};
 float4 a=q[i],m=bins[i],g=ice[i];
 #pragma unroll
 for(int d=0;d<6;d++){
    int j=neighbors[d];
    float k=.5f*(K[i]+K[j])*fminf(1.f,rho0(j/X%Y)/rho0(y));
    exchange4(a,q[i],q[j],k);
    exchange4(m,bins[i],bins[j],k);
    exchange4(g,ice[i],ice[j],k);
 }
 a.z=m.x+m.y+m.z+m.w;
 Q[i]=a; B[i]=m; I[i]=g;
}
// Bulk ice relaxation. Charge remains as a transported tracer.
extern "C" __global__ void sublimate(float4* q,float4* ice,float latent,float2* profile,float4* thermal,float4* env){
 GRID
 float4 a=q[i];
 float temp=(profile?profile[y].x:25-.71f*y)+2*a.x;
 if(thermal)temp=thermal[i].x*env[y].z-273.15f;
 if(temp>=0 || ice[i].x<=0)return;
 float cap=.98f*expf(.23f*a.x-.022f*y+.0097f*temp);
 if(thermal)cap=capacity(temp+273.15f,env[y],env[0].y)*expf(.0097f*temp);
 float deficit=fmaxf(0,cap-a.y);
 float loss=fminf(.32f*deficit,ice[i].x*.18f*sat(deficit/cap));
 if(thermal)thermal[i].x-=2823.f*env[0].y*loss/env[y].z;
 ice[i].x-=loss;
 q[i].y+=loss;
 q[i].x-=(latent+.13f)*loss;
}

// Normalized boundary-layer supply, depleted by ventilation through its top.
extern "C" __global__ void recharge(float* reserve,float4* v){
 int j=blockIdx.x*blockDim.x+threadIdx.x;
 if(j>=X*Z)return;
 int i=j%X+X*11+S*(j/X);
 float R=reserve[j];
 reserve[j]=sat(R+.014f*(1-R)-.055f*fmaxf(0,v[i].y)*R);
}


// MAC projection of the fine velocity increment. Child bits are xyz.
// Missing neighbors close the increment only; parent flow can cross the patch.
__device__ int adjacent(int* slots,int i,int j,int k,int bit,int stride,bool plus){
 int d=j;
 if(bool(k&bit)==plus){
    int a=bit==1?i%X:(bit==2?i/X%Y:i/S);
    int size=bit==1?X:(bit==2?Y:Z);
    if(plus?a==size-1:a==0)return -1;
    d=slots[i+(plus?stride:-stride)];
 }
 return d<0?-1:8*d+(k^bit);
}
#define FINE_INDEX int t=blockIdx.x*blockDim.x+threadIdx.x,j=t/8,k=t%8; if(j>=count)return; int i=ids[j];
#define NB(bit,stride,plus) adjacent(slots,i,j,k,bit,stride,plus)
extern "C" __global__ void fine_rhs(int* ids,int count,int* slots,float4* m,float* rhs){
 FINE_INDEX
 int l=NB(1,1,false),b=NB(2,X,false),f=NB(4,S,false);
 float4 a=m[t];
 float dx=(NB(1,1,true)<0?0:a.z)-(l<0?0:m[l].z);
 float dy=(NB(2,X,true)<0?0:a.x)-(b<0?0:m[b].x);
 float dz=(NB(4,S,true)<0?0:a.w)-(f<0?0:m[f].w);
 rhs[t]=2*(dx+dy+dz);
}
extern "C" __global__ void fine_pressure(int* ids,int count,int* slots,float* rhs,float* p,float* out){
 FINE_INDEX
 // h=1/2. Homogeneous Neumann ghost pressure, weighted Jacobi.
 float c=p[t],sum=0;
 #define ACC(bit,stride) {int l=NB(bit,stride,false),r=NB(bit,stride,true);sum+=(l<0?c:p[l])+(r<0?c:p[r]);}
 ACC(1,1) ACC(2,X) ACC(4,S)
 #undef ACC
 out[t]=mix(c,(sum-.25f*rhs[t])/6,.8f);
}
extern "C" __global__ void fine_project(int* ids,int count,int* slots,float* p,float4* m,float4* delta){
 FINE_INDEX
 int r=NB(1,1,true),u=NB(2,X,true),h=NB(4,S,true);
 float4 a=m[t];
 a.z=r<0?0:a.z-2*(p[r]-p[t]);
 float predicted=a.x;
 a.x=u<0?0:a.x-2*(p[u]-p[t]);
 a.w=h<0?0:a.w-2*(p[h]-p[t]);
 a.y+=a.x-predicted;
 m[t]=a;
 float x=(k&1)?a.z:0,y=(k&2)?a.x:0,z=(k&4)?a.w:0;
 unsigned lanes=__activemask();
 for(int d=1;d<8;d*=2){
    x+=__shfl_xor_sync(lanes,x,d,8);
    y+=__shfl_xor_sync(lanes,y,d,8);
    z+=__shfl_xor_sync(lanes,z,d,8);
 }
 if(!k)delta[i]=make_float4(.25f*x,.25f*y,.25f*z,0);
}
extern "C" __global__ void synchronize_faces(int* ids,int count,float4* delta,float4* m,float4* v){
 FINE_INDEX
 float4 a=m[t],d=delta[i];
 if(!k){
    v[i].x+=d.x;v[i].y+=d.y;v[i].z+=d.z;
 }
 // Linear interpolation in the face-normal direction inside each parent.
 a.z-=(k&1)?d.x:.5f*(d.x+(i%X?delta[i-1].x:0));
 a.w-=(k&4)?d.z:.5f*(d.z+(i>=S?delta[i-S].z:0));
 float dy=(k&2)?d.y:.5f*(d.y+(i/X%Y?delta[i-X].y:0));
 a.y-=dy; // remove the resolved part of the lift
 a.x-=dy;
 m[t]=a;
}

// Composite pressure correction. Parent spacing 1, fine spacing 1/2.
// Across a transition, centroid distance = 3/4 and subface area = 1/4.
__device__ int face_child(int bit,int a){
 return bit==1?2*a:(bit==2?(a&1)+4*(a>>1):a);
}
extern "C" __global__ void composite_parent(int* slots,float* pc,float* pf,float* rhs,float* out){
 GRID NEIGH
 if(slots[i]>=0){out[i]=0;return;}
 int nb[6]={l,r,b,t,f,h};
 float sum=0,w=0;
 #pragma unroll
 for(int d=0;d<6;d++){
    int u=nb[d],j=slots[u],bit=1<<(d/2);
    if(u==i)continue;
    if(j<0){sum+=pc[u];w+=1;}
    else{
       for(int a=0;a<4;a++)sum+=pf[8*j+face_child(bit,a)+(d%2?0:bit)]/3;
       w+=4.f/3;
    }
 }
 out[i]=mix(pc[i],(sum-rhs[i])/w,.8f);
}
extern "C" __global__ void composite_child(int* ids,int count,int* slots,float* pc,float* pf,
 float* rhs,float* crhs,float* out,int residual){
 FINE_INDEX
 int stride[3]={1,X,S},pos[3]={i%X,i/X%Y,i/S},sizes[3]={X,Y,Z};
 float sum=0,w=0;
 #pragma unroll
 for(int d=0;d<6;d++){
    int a=d/2,bit=1<<a;
    bool plus=d%2;
    int u=NB(bit,stride[a],plus);
    if(u>=0){sum+=4*pf[u];w+=4;}
    else if(plus?pos[a]<sizes[a]-1:pos[a]>0){
       sum+=(8.f/3)*pc[i+(plus?stride[a]:-stride[a])];w+=8.f/3;
    }
 }
 out[t]=residual?rhs[t]+crhs[i]-sum+w*pf[t]:mix(pf[t],(sum-rhs[t]-crhs[i])/w,.8f);
}
// Positive face velocity correction for one subface. Coarse faces own
// all four values when the low side is unrefined.
__device__ float correction(int i,int u,int bit,int k,int* slots,float* pc,float* pf,float4* m){
 int l=slots[i],r=slots[u];
 if(l<0 && r<0)return pc[i]-pc[u];
 float a=l<0?pc[i]:pf[8*l+k+bit],b=r<0?pc[u]:pf[8*r+k];
 if(l<0 || r<0)return (a-b)*(4.f/3);
 float4 vel=m[8*l+k+bit];
 return 2*(a-b)+(bit==1?vel.z:(bit==2?vel.x:vel.w));
}
__device__ float mean_corr(int i,int u,int bit,int* slots,float* pc,float* pf,float4* m){
 if(i==u)return 0;
 if(slots[i]<0 && slots[u]<0)return pc[i]-pc[u];
 float sum=0;
 for(int a=0;a<4;a++)sum+=correction(i,u,bit,face_child(bit,a),slots,pc,pf,m);
 return .25f*sum;
}
extern "C" __global__ void composite_delta(int* slots,float* pc,float* pf,float4* m,float4* delta){
 GRID NEIGH
 delta[i]=make_float4(mean_corr(i,r,1,slots,pc,pf,m),mean_corr(i,t,2,slots,pc,pf,m),
                      mean_corr(i,h,4,slots,pc,pf,m),0);
}
extern "C" __global__ void composite_project(int* ids,int count,int* slots,float* pc,float* pf,float4* m){
 FINE_INDEX
 int stride[3]={1,X,S},pos[3]={i%X,i/X%Y,i/S},sizes[3]={X,Y,Z};
 float4 a=m[t];
 float old=a.x;
 float vel[3]={a.z,a.x,a.w};
 for(int d=0;d<3;d++){
    int u=NB(1<<d,stride[d],true);
    if(u>=0)vel[d]+=2*(pf[t]-pf[u]);
    else vel[d]=pos[d]<sizes[d]-1?(pf[t]-pc[i+stride[d]])*(4.f/3):0;
 }
 m[t]=make_float4(vel[1],a.y+vel[1]-old,vel[0],vel[2]);
}
extern "C" __global__ void update_open(int* slots,float4* v,float4* delta){
 GRID
 if(slots[i]<0){
    v[i].x+=delta[i].x; v[i].y+=delta[i].y; v[i].z+=delta[i].z;
 }
}

// Limited defect between the upwind subface flux and its coarse analogue.
// Only the defect is exchanged; coarse advection has already occurred.
__device__ float4 defect(int i,int u,int bit,float vel,int* slots,float4* base,float4* fine,
 float4* m,float* pc,float* pf,float dc){
 float4 d=make_float4(0,0,0,0);
 int l=slots[i],r=slots[u];
 if(i==u || (l<0 && r<0))return d;
 for(int a=0;a<4;a++){
    int k=face_child(bit,a);
    float dv=correction(i,u,bit,k,slots,pc,pf,m)-dc;
    float speed=vel+dv;
    float4 donor=speed>0?(l<0?base[i]:fine[8*l+k+bit]):(r<0?base[u]:fine[8*r+k]);
    float4 ref=vel>0?base[i]:base[u];
    d.x+=speed*donor.z-vel*ref.z;
    d.y+=speed*donor.w-vel*ref.w;
    d.z+=speed*donor.x-vel*ref.x;
 }
 // Underrelax the defect and limit each outgoing face to 1/6 of availability.
 d.x*=.25f*.35f;
 float cap=.16f*fminf(rho0(i/X%Y),rho0(u/X%Y));
 d.y=fminf(cap*base[i].w,fmaxf(-cap*base[u].w,d.y*.25f*.35f));
 d.z=fminf(cap*base[i].x,fmaxf(-cap*base[u].x,d.z*.25f*.35f));
 return d;
}
extern "C" __global__ void reflux(int* slots,float4* base,float4* fine,float4* m,
 float* pc,float* pf,float4* v,float4* delta,float4* q,float4* bins){
 GRID NEIGH
 if(slots[i]<0 && slots[l]<0 && slots[r]<0 && slots[b]<0 && slots[t]<0 && slots[f]<0 && slots[h]<0)return;
 float4 change=make_float4(0,0,0,0);
 #define APPLY(L,R,BIT,C,SIGN) {float4 d=defect(L,R,BIT,v[L].C+delta[L].C,slots,base,fine,m,pc,pf,delta[L].C); change.x+=SIGN*d.x;change.y+=SIGN*d.y;change.z+=SIGN*d.z;}
 APPLY(l,i,1,x,1) APPLY(i,r,1,x,-1)
 APPLY(b,i,2,y,1) APPLY(i,t,2,y,-1)
 APPLY(f,i,4,z,1) APPLY(i,h,4,z,-1)
 #undef APPLY
 change.x/=rho0(y);change.y/=rho0(y);change.z/=rho0(y);
 float4 a=q[i];
 if(bins){
    float4 s=bins[i];
    float mass=s.x+s.y+s.z+s.w;
    float scale=mass>1e-15f?(a.z+change.z)/mass:0;
    bins[i]=mass>1e-15f?make_float4(s.x*scale,s.y*scale,s.z*scale,s.w*scale):make_float4(a.z+change.z,0,0,0);
 }
 q[i]=make_float4(a.x+change.x,a.y+change.y,a.z+change.z,a.w);
}
extern "C" __global__ void sync_scalars(int* slots,float4* base,float4* fine,float4* q){
 GRID
 int j=slots[i];
 float4 a=base[i],b=q[i];
 if(j>=0)for(int k=0;k<8;k++){
    float4 s=fine[8*j+k];
    s.x=a.x>1e-12f?s.x*(b.z/a.x):b.z;
    s.w=a.w>1e-12f?s.w*(b.y/a.w):b.y;
    s.z+=b.x-a.z;
    fine[8*j+k]=s;
 }
 base[i]=make_float4(b.z,a.y,b.x,b.y);
}


// Split conservative donor transport. Each half step exports at most
// half the local mass per face. The bottom face drains precipitation.
extern "C" __global__ void rain_flux(float4* v,float* a,float* dest,int axis,float* runoff,float2* wet,float2* outWet,float2* ground){
 GRID NEIGH
 int low=axis==0?l:axis==1?b:f,high=axis==0?r:axis==1?t:h;
 float lo=axis==0?v[low].x:axis==1?v[low].y:v[low].z;
 float hi=axis==0?v[i].x:axis==1?v[i].y:v[i].z;
 float fall=axis==1?.92f:0;
 float left=low==i?-fall*a[i]:flux(lo-fall,a[low],a[i]);
 float right=high==i&&!(THROUGH&&axis==0)?0:flux(hi-fall,a[i],a[high]);
 float wl=axis==1?fminf(1.f,rho0(y-1)/rho0(y)):1;
 float wr=axis==1?fminf(1.f,rho0(y+1)/rho0(y)):1;
 dest[i]=fmaxf(0,a[i]+.5f*(wl*left-wr*right));
 if(wet){
    float2 c=wet[i];
    float vl=low==i?-fall:lo-fall;
    float vr=high==i&&!(THROUGH&&axis==0)?0:hi-fall;
    float lp=flux(vl,wet[low].x,c.x),ln=flux(vl,wet[low].y,c.y);
    outWet[i]=make_float2(c.x+.5f*(wl*lp-wr*flux(vr,c.x,wet[high].x)),
                          c.y+.5f*(wl*ln-wr*flux(vr,c.y,wet[high].y)));
    if(!y && axis==1){
       ground[x+X*z].x-=.5f*lp;ground[x+X*z].y-=.5f*ln;
    }
 }
 if(y==0 && axis==1)runoff[x+X*z]-=.5f*left;
}
// Cooling tracer diagnoses recent evaporation; only the temperature
// perturbation drives buoyancy in the next projected update.
extern "C" __global__ void rain_exchange(float4* q,float4* v,float* rain,float* cold,
 float* next,float latent,float cooling,float supply,float* source,float* origin,float4* parcels,float4* env,int unified,const float2* net){
 GRID
 float4 u=v[i],a=q[i];
 float cap=.98f*expf(.23f*a.x-.022f*y);
 if(unified)cap=rain_capacity(parcels[i].x*env[y].z,env[y],env[0].y,net);
 float speed=sqrtf(u.x*u.x+u.z*u.z);
 float water=rain[i];
 float deficit=fmaxf(0,cap-a.y);
 float evap=fminf(water,fminf(.45f*deficit,.045f*sqrtf(water)*deficit/fmaxf(.1f,cap)));
 float add=supply*.060f*expf(-.32f*y)*sat(.12f+speed*2)*fmaxf(0,.96f*fminf(1.08f,cap)-a.y-evap);
 rain[i]-=evap;
 q[i].y+=evap+add;
 if(origin)origin[i]=sat((a.y*origin[i]+add)/fmaxf(1e-8f,q[i].y));
 q[i].x-=cooling*latent*evap;
 next[i]=.972f*tri(cold,x-u.x,y-u.y,z-u.z)+latent*evap;
 if(parcels){
    float scale=env[0].y;
    parcels[i].y+=scale*(evap+add);
    parcels[i].x-=cooling*2490.f*scale*evap/env[y].z;
 }
 source[i]=add;
}

extern "C" __global__ void mirror_vapor(float4* q,float4* parcels,float scale){
 GRID
 parcels[i].y=q[i].y*scale;
}


// Conservative unsplit scalar update. Face velocities are in cells/step.
// Pack theta relative to 300 K to avoid amplifying projection residuals.
extern "C" __global__ void fv_pack(float4* v,float4* q,float4* parcels,float* outflow){
 GRID NEIGH
 q[i].z=parcels[i].x-300.f;
 outflow[i]=(r==i&&!THROUGH?0:fmaxf(v[i].x,0))+(l==i?0:fmaxf(-v[l].x,0))
           +(t==i?0:fmaxf(v[i].y,0)*faceR(y)/rho0(y))+(b==i?0:fmaxf(-v[b].y,0)*faceR(y-1)/rho0(y))
           +(h==i?0:fmaxf(v[i].z,0))+(f==i?0:fmaxf(-v[f].z,0));
}
__device__ float limited(float a,float b){
 return fmaxf(0,fminf(a,b))+fminf(0,fmaxf(a,b));
}
__device__ float4 face_flux(float4* field,int l,int r,int ll,int rr,float u,float dt,float* outflow){
 int j=u>=0?l:r;
 float4 c=field[j],a=field[u>=0?ll:l],b=field[u>=0?r:rr];
 float scale=.5f*copysignf(1-dt*outflow[j],u);
 #define FVAL(k) (u*dt)*(c.k+scale*limited(c.k-a.k,b.k-c.k))
 return make_float4(FVAL(x),FVAL(y),FVAL(z),FVAL(w));
 #undef FVAL
}
extern "C" __global__ void fv_step(float4* v,float4* field,float4* dst,float* outflow,float dt,float4* env,float* work,float* inlet,int liquid){
 GRID NEIGH
 float4 a=field[i];
 #define AXIS(L,R,D,C,POS,LEN) { \
    float4 lo=face_flux(field,L,i,POS>1?i-2*D:L,R,L==i?0:v[L].C,dt,outflow); \
    float4 hi=face_flux(field,i,R,L,POS<LEN-2?i+2*D:R,R==i?0:v[i].C,dt,outflow); \
    float wl=D==X?faceR(y-1)/rho0(y):1,wr=D==X?faceR(y)/rho0(y):1; \
    a.x+=wl*lo.x-wr*hi.x;a.y+=wl*lo.y-wr*hi.y;a.z+=wl*lo.z-wr*hi.z;a.w+=wl*lo.w-wr*hi.w; \
    if(work && D==X && R!=i)work[i]+=1004.f*wr*hi.z*(env[y+1].z-env[y].z); }
 AXIS(l,r,1,x,x,X)
 AXIS(b,t,X,y,y,Y)
 AXIS(f,h,S,z,z,Z)
 #undef AXIS
 // Prescribed vapor and environmental theta enter with no hydrometeors.
 // The outlet uses the last interior state (zero normal gradient).
 if(THROUGH && !x && !liquid){
    float amount=dt*v[i+X-1].x;
    a.y+=amount*inlet[y];
    a.z+=amount*(env[y].x-300.f);
 }
 if(THROUGH && x==X-1){
    float amount=dt*v[i].x;
    float4 c=field[i];
    a.x-=amount*c.x;a.y-=amount*c.y;a.z-=amount*c.z;a.w-=amount*c.w;
 }
 dst[i]=a;
}
extern "C" __global__ void fv_unpack(float4* q,float4* bins,float4* parcels){
 GRID
 float4 m=bins[i];
 parcels[i].x=q[i].z+300.f;
 q[i].z=m.x+m.y+m.z+m.w;
}
