// Runs on the phone's audio thread: keeps a small reserve of sound and hides gaps in it.
// Packet: number (uint32), 120 stereo samples, then a copy of the 120 from BACK packets earlier.
// Smooth: START is the usual reserve. Each freeze that empties it raises the reserve by what was missing.
const START=165*48, EASE=0.003, MOST=1500*48;
const F=120, N=8192, LEN=F*N, BACK=8, H=4096, BK=120, BLEN=12000, CF=240;
class P extends AudioWorkletProcessor{
  constructor(){super();this.L=new Float32Array(LEN);this.R=new Float32Array(LEN);this.tag=new Float64Array(N).fill(-1);
    this.hL=new Float32Array(H);this.hR=new Float32Array(H);this.hp=0; // recent output, reused to hide gaps
    this.cL=new Float32Array(1200);this.cR=new Float32Array(1200);this.gap=0;this.mix=1;this.bad=false; // gap: samples of concealment so far; mix: 1 = real sound only
    this.margin=1200;this.target=START;this.avg=0;this.gaming=false;this.lvlSum=0;this.lvlN=0;this.tick=0;this.rate=1;this.stalled=false;this.wasLost=-1;
    this.s={recv:0,healed:0,lost:0,late:0,stalls:0,stallMs:0,skips:0,played:0};this.clear();
    this.port.onmessage=e=>{const d=e.data;if(d.mode){this.gaming=d.mode==='gaming';this.margin=(this.gaming?4:25)*48;return}
      if(d.reset){this.clear();return}
      const seq=new DataView(d).getUint32(0,true),a=new Int16Array(d,4);this.s.recv++;
      this.put(seq,a,0,false);if(seq>=BACK)this.put(seq-BACK,a,F*2,true);}}
  clear(){this.head=-1;this.pos=-1;this.next=-1;this.tag.fill(-1);this.b=[1e9];this.bn=0}
  put(seq,a,o,copy){const k=seq%N;if(this.tag[k]===seq)return;
    if(copy&&(this.next<0||seq<this.next))return;
    if(this.pos>=0&&(seq+1)*F<=this.pos){if(!copy)this.s.late++;return}
    if(copy)this.s.healed++;
    this.tag[k]=seq;const q=k*F;for(let i=0;i<F;i++){this.L[q+i]=a[o+i*2]/32768;this.R[q+i]=a[o+i*2+1]/32768}
    const h=(seq+1)*F;if(h>this.head)this.head=h;if(this.next<0)this.next=seq;}
  start(n){const want=this.reserve()+n;if(this.head-this.next*F<want)return false;this.pos=this.head-want;this.avg=want;return true}
  reserve(){return this.gaming?this.margin+1920:this.target}
  hide(){this.gap=0;this.mix=0; // snapshot what was just heard, newest first
    for(let j=0;j<1200;j++){const q=(this.hp-1-j+H)%H;this.cL[j]=this.hL[q];this.cR[j]=this.hR[q]}
    // find the repeat length that best matches the last 5 ms, so the gap continues the same pitch
    let best=1e9,c=this.cL,d=this.cR;this.lag=480;
    for(let g=120;g<940;g++){let e=0;for(let i=0;i<240&&e<best;i+=3)e+=Math.abs(c[i]-c[i+g])+Math.abs(d[i]-d[i+g]);if(e<best){best=e;this.lag=g}}}
  process(_,outs){const O=outs[0],l=O[0],r=O[1]||O[0],n=l.length;
    if(this.head<0||(this.pos<0&&!this.start(n)))return true;
    let lvl=this.head-this.pos;
    if(lvl>(this.gaming?48*300:MOST)){this.pos=this.head-this.reserve()-n;this.s.skips++;this.b=[1e9];lvl=this.head-this.pos;this.bad=false;this.hide()}
    this.avg+=(lvl-this.avg)*n/96000;this.target=Math.max(START,this.target-n*EASE);
    this.lvlSum+=lvl;this.lvlN++;
    const b=this.b,after=lvl-n;if(after<b[0])b[0]=after;
    if((this.bn+=n)>=BLEN){this.bn=0;b.unshift(1e9);if(b.length>BK)b.pop()}
    // Steer by how much spare sound we had at the worst moment lately: 30 s for Smooth, 1 s for Gaming.
    if(this.tick%16===0){let m=1e9;const span=this.gaming?4:b.length;for(let i=0;i<span&&i<b.length;i++)if(b[i]<m)m=b[i];
      this.low=m<1e8?m:null;
      // Gaming: if even the worst of the last second had plenty to spare, drop the extra at once.
      if(this.gaming&&b.length>=4&&this.low!==null&&this.low-this.margin>720){const cut=this.low-this.margin;this.hide();this.pos+=cut;for(let i=0;i<b.length;i++)if(b[i]<1e8)b[i]-=cut;this.low=this.margin;this.s.skips++}
      // Smooth only trims when the usual level is above target and the worst moment still had room.
      const x=this.low===null?0:this.gaming?this.low-this.margin:Math.min(this.low-this.margin,this.avg-this.target);
      this.rate=x>0&&b.length<12?1:1+Math.max(!this.gaming&&this.avg<this.target-3840?-0.008:-0.003,Math.min(x>1920?0.01:0.005,x/48000))}
    let stalled=0;
    for(let i=0;i<n;i++){const p=Math.floor(this.pos),f=this.pos-p,dry=p+1>=this.head;let x=0,y=0,ok=false;
      if(!dry){const s0=Math.floor(p/F),s1=Math.floor((p+1)/F);
        ok=this.tag[s0%N]===s0&&this.tag[s1%N]===s1;
        if(ok){const a=p%LEN,c=(p+1)%LEN;x=this.L[a]+(this.L[c]-this.L[a])*f;y=this.R[a]+(this.R[c]-this.R[a])*f}
        else if(this.tag[s0%N]!==s0&&this.wasLost!==s0){this.wasLost=s0;this.s.lost++}
        this.pos+=this.rate;this.s.played++}
      else stalled++;
      if(!ok&&!this.bad)this.hide();this.bad=!ok;
      if(this.mix<1){
      // Hide the gap: keep repeating the last cycle, fade it out, blend real sound back in.
      const j=this.gap++;let cx=0,cy=0;
      if(j<1200){const g=1-j/1200,L=this.lag,q=L-1-j%L,e=Math.exp(-j/60);cx=(this.cL[q]+(this.cL[0]-this.cL[L])*e)*g;cy=(this.cR[q]+(this.cR[0]-this.cR[L])*e)*g}
      if(ok)this.mix=Math.min(1,this.mix+1/CF);
      const m=.5-.5*Math.cos(Math.PI*this.mix);x=cx*(1-m)+x*m;y=cy*(1-m)+y*m}
      l[i]=x;r[i]=y;this.hL[this.hp]=x;this.hR[this.hp]=y;this.hp=(this.hp+1)%H}
    const adj=(this.rate-1)*(n-stalled)-stalled;for(let i=0;i<b.length;i++)if(b[i]<1e8)b[i]-=adj;
    if(stalled&&!this.gaming)this.target=Math.min(MOST*.6,Math.max(this.target,this.avg)+stalled);
    if(stalled){this.s.stallMs+=stalled/48;if(!this.stalled)this.s.stalls++}this.stalled=stalled>0;
    if(++this.tick%94===0){this.port.postMessage({...this.s,bufMs:this.lvlSum/this.lvlN/48,lowMs:this.low===null?null:this.low/48,rate:this.rate});this.lvlSum=this.lvlN=0}
    return true}}
registerProcessor('pc-player',P);
