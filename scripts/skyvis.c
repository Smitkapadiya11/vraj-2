// Sky visibility + average open direction on a 3 m grid around the plot. in: boxes file (x0 x1 z0 z1 h); out: raw RGB (bx,bz,V)
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#define NX 76
#define NZ 76
#define NY 20
#define ND 256
int main(int c,char**v){ FILE*f=fopen(v[1],"r"); static float b[4096][5]; int n=0; while(fscanf(f,"%f %f %f %f %f",&b[n][0],&b[n][1],&b[n][2],&b[n][3],&b[n][4])==5)n++; fclose(f);
 float D[ND][3]; for(int i=0;i<ND;i++){float y=(i+.5f)/ND,r=sqrtf(1-y*y),a=i*2.3999632f; D[i][0]=r*cosf(a);D[i][1]=y;D[i][2]=r*sinf(a);}
 unsigned char*o=malloc(NX*NY*NZ*3);
 for(int k=0;k<NY;k++)for(int j=0;j<NZ;j++)for(int i=0;i<NX;i++){ float p[3]={-100+3.f*(i+.5f),3.f*k+1.0f,-114+3.f*(j+.5f)}; float s=0,bx=0,by=0,bz=0,w=0; int in=0;
  for(int q=0;q<n;q++) if(p[0]>b[q][0]&&p[0]<b[q][1]&&p[2]>b[q][2]&&p[2]<b[q][3]&&p[1]<b[q][4]) in=1;
  if(!in) for(int d=0;d<ND;d++){ float*e=D[d]; int hit=0; for(int q=0;q<n&&!hit;q++){ float t0=0,t1=1e9; float lo[3]={b[q][0],0,b[q][2]},hi[3]={b[q][1],b[q][4],b[q][3]}; for(int a=0;a<3;a++){ float iv=1/(fabsf(e[a])<1e-6f?1e-6f:e[a]); float A=(lo[a]-p[a])*iv,B=(hi[a]-p[a])*iv; if(A>B){float t=A;A=B;B=t;} if(A>t0)t0=A; if(B<t1)t1=B;} if(t0<t1)hit=1; }
    w++; if(!hit){s++;bx+=e[0];by+=e[1];bz+=e[2];} }
  float V=in?-1:s/w,l=sqrtf(bx*bx+by*by+bz*bz)+1e-6f; unsigned char*u=o+3*((k*NZ+j)*NX+i); u[0]=127.5f+127.5f*bx/l; u[1]=127.5f+127.5f*bz/l; u[2]=in?0:1+254*V; }
 // voxels inside walls borrow from their open neighbours, so bilinear lookups near a facade never read black
 for(int it=0;it<3;it++){ unsigned char*t=malloc(NX*NY*NZ*3); for(int i=0;i<NX*NY*NZ*3;i++)t[i]=o[i]; for(int k=0;k<NY;k++)for(int j=0;j<NZ;j++)for(int i=0;i<NX;i++){ int id=(k*NZ+j)*NX+i; if(o[3*id+2])continue; int S[3]={0,0,0},m=0; for(int dk=-1;dk<=1;dk++)for(int dj=-1;dj<=1;dj++)for(int di=-1;di<=1;di++){int a=i+di,e=j+dj,g=k+dk; if(a<0||e<0||g<0||a>=NX||e>=NZ||g>=NY)continue; int q=(g*NZ+e)*NX+a; if(o[3*q+2]){S[0]+=o[3*q];S[1]+=o[3*q+1];S[2]+=o[3*q+2];m++;}} if(m){t[3*id]=S[0]/m;t[3*id+1]=S[1]/m;t[3*id+2]=S[2]/m;} } for(int i=0;i<NX*NY*NZ*3;i++)o[i]=t[i]; free(t);}
 fwrite(o,1,NX*NY*NZ*3,stdout); }
