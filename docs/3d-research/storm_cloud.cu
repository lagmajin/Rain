// Grid coordinates, y up. Velocity in cells per step.
#define X 160
#define Y 112
#define Z 96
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
extern "C" __global__ void evolve(float4* v,float4* q,float4* V,float4* Q,float* noise,float time,float latent,float wind){
 GRID
 float4 u=v[i];
 float a=x-u.x,d=y-u.y,e=z-u.z;
 float4 w=tri(v,a,d,e),m=tri(q,a,d,e);
 // Perturbation temperature, vapor, condensate, advected texture.
 float n=tri(noise,x,10+.25f*time,z);
 float src=expf(-sq((x-69+5*sinf(time*.041f))/23)-sq((z-48)/17)-sq((y-6)/5));
 float feed=sat(src*(.42f+.19f*n+.14f*sinf(time*.13f+x*.32f)));
 m.x=mix(m.x,.78f+.16f*n,feed);
 m.y=mix(m.y,.875f+.063f*n,feed);
 m.w=mix(m.w,n,feed);
 float cap=.98f*expf(.23f*m.x-.022f*y);
 float change=fmaxf(-m.z,.38f*(m.y-cap));
 m.y-=change;m.z+=change;
 m.x=m.x*.994f+latent*change-w.y*(.004f+.075f*sat((y-64)/13.f));
 float fade=sat(fminf(fminf(x,X-1-x),fminf(z,Z-1-z))*.12f)*sat((Y-1-y)*.12f);
 m.x*=fade;m.y*=fade;m.z*=fade;
 w.x=mix(w.x,wind*(.2f+y*.012f),.028f)+.014f*noise[i];
 w.y=w.y*.984f+.053f*m.x-.026f*m.z;
 w.z=w.z*.98f+.014f*tri(noise,x+17,y,z+7);
 w.x*=fade;w.y*=fade*sat(y*.25f);w.z*=fade;
 V[i]=w;Q[i]=m;
}
extern "C" __global__ void divergence(float4* v,float* rhs){
 GRID NEIGH
 rhs[i]=v[i].x-v[l].x+v[i].y-v[b].y+v[i].z-v[f].z;
}
extern "C" __global__ void jacobi(float* p,float* next,float* rhs){
 GRID NEIGH
 next[i]=(p[l]+p[r]+p[b]+p[t]+p[f]+p[h]-rhs[i])/6;
}
extern "C" __global__ void project(float4* v,float* p){
 GRID NEIGH
 v[i].x=(x&&x<X-1)?v[i].x-(p[r]-p[i]):0;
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
extern "C" __global__ void march(float* rho,float* sun,float* noise,float* skyLut,unsigned char* out,int W,int H,float angle,float tm){
 int i=blockIdx.x*blockDim.x+threadIdx.x;if(i>=W*H)return;
 int px=i%W,py=i/W;
 float u=(px-W*.5f)*126/H,v=(H*.5f-py)*126/H;
 float cs=cosf(angle),sn=sinf(angle);
 float *sky=skyLut+3*py;
 float glow=expf(-sq((u+104)/62)-sq((v+18)/40));
 float R=sky[0]+glow*.70f,G=sky[1]+glow*.34f,B=sky[2]+glow*.10f;
 float tr=1,dr=0,dg=0,db=0;
 // Orthographic orbit, another stable sub-step per pixel to suppress slices.
 unsigned int seed=i*747796405u+2891336453u; seed=(seed^(seed>>16))*2246822519u;
 float jitter=(seed&65535)/65536.f;
 for(float s=-95+jitter*.72f;s<95&&tr>.003f;s+=.72f){
    float x=80+cs*u+sn*s,y=49+v+.085f*s,z=48+cs*s-sn*u;
    if(x<=0||x>=X-1||y<=0||y>=Y-1||z<=0||z>=Z-1)continue;
    float den=tri(rho,x,y,z);
    if(den<.0001f)continue;
    // Fold coordinates continuously to avoid jumps at volume seams.
    float fine=tri(noise,fabsf(fmodf(x*3.1f-tm*.16f+318,318)-159),
                   fabsf(fmodf(y*3.1f-tm*.52f+444,222)-111),
                   fabsf(fmodf(z*3.1f,190)-95));
    float alpha=-expm1f(-den*.78f*fmaxf(.08f,1+.45f*fine));
    float light=tri(sun,x,y,z)*fmaxf(.68f,1+.085f*fine);
    float m=tr*alpha,ambient=.04f+.22f*sat(y/90);
    dr+=m*(ambient*.65f+1.65f*light);
    dg+=m*(ambient*.87f+1.09f*light);
    db+=m*(ambient*1.45f+.72f*light);
    tr*=1-alpha;
 }
 float color[3]={tr*R+dr,tr*G+dg,tr*B+db};
 for(int j=0;j<3;j++)out[3*i+j]=255*sqrtf(1-expf(-color[j]*1.25f));
}
