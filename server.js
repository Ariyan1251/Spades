const express=require('express'),app=express(),http=require('http').createServer(app);
const io=new (require('socket.io').Server)(http);
app.get('/',(q,r)=>r.sendFile(__dirname+'/index.html'));
const rooms={};
const suit=c=>c[0],rank=c=>+c.slice(1),team=s=>s%2,next=s=>(s+1)%4;

function newGame(r){r.score=[0,0];r.bags=[0,0];r.dealer=Math.random()*4|0;r.winner=null;deal(r)}
function deal(r){
  const d=[];for(const s of 'SHCD')for(let n=2;n<=14;n++)d.push(s+n);
  for(let i=51;i>0;i--){const j=require('crypto').randomInt(i+1);[d[i],d[j]]=[d[j],d[i]]}
  const order='SHCD';
  r.hands=[0,1,2,3].map(i=>d.slice(i*13,i*13+13).sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0])||rank(b)-rank(a)));
  Object.assign(r,{phase:'bid',bids:[null,null,null,null],tricks:[0,0,0,0],trick:[],broken:false,played:0,turn:next(r.dealer)});
}
function legal(r,s){
  if(r.phase!=='play'||r.turn!==s)return[];
  const h=r.hands[s];let o;
  if(!r.trick.length)o=(r.played===0||!r.broken)?h.filter(c=>suit(c)!=='S'):h;
  else{
    o=h.filter(c=>suit(c)===suit(r.trick[0].c));
    if(!o.length)o=r.played===0?h.filter(c=>suit(c)!=='S'):h;
  }
  return o.length?o:h;
}
function canTram(r,s){
  const h=r.hands[s];
  if(r.phase!=='play'||r.turn!==s||r.trick.length||r.played===0||h.length<2)return false;
  const others=r.hands.filter((_,i)=>i!==s).flat();
  const sure=h.every(c=>!others.some(o=>suit(o)===suit(c)&&rank(o)>rank(c)));
  return sure&&(h.every(c=>suit(c)==='S')||!others.some(c=>suit(c)==='S'));
}
function score(r){
  const lines=[];
  for(const t of [0,1]){
    let bid=0,took=0,pts=0,bags=0;
    for(const s of [t,t+2]){
      const b=r.bids[s],k=r.tricks[s];
      if(b===0){pts+=k?-100:100;pts+=k;bags+=k}
      else{bid+=b;took+=k}
    }
    if(bid){if(took>=bid){pts+=10*bid+took-bid;bags+=took-bid}else pts-=10*bid}
    if(r.pen)pts-=100*(Math.floor((r.bags[t]+bags)/10)-Math.floor(r.bags[t]/10));
    r.bags[t]+=bags;r.score[t]+=pts;
    lines.push(`${r.names[t]} & ${r.names[t+2]}: ${pts>0?'+':''}${pts}`);
  }
  r.msg=lines.join('  |  ');
  const [a,b]=r.score;
  if((Math.max(a,b)>=r.target||Math.min(a,b)<=-200)&&a!==b){r.phase='over';r.winner=a>b?0:1}
  else{r.phase='scored';r.turn=-1;setTimeout(()=>{r.dealer=next(r.dealer);deal(r);send(r)},6000)}
}
function send(r){
  r.ids.forEach((id,s)=>{if(!id)return;
    io.to(id).emit('state',{code:r.code,you:s,phase:r.phase,names:r.names,online:r.ids.map(Boolean),
      hand:r.hands?r.hands[s]:[],legal:r.hands?legal(r,s):[],tram:r.hands?canTram(r,s):false,
      bids:r.bids,tricks:r.tricks,trick:r.trick,turn:r.turn,dealer:r.dealer,score:r.score,bags:r.bags,
      msg:r.msg,winner:r.winner,target:r.target});
  });
}
io.on('connection',sock=>{
  let r,s;
  sock.on('join',d=>{
    if(r||!d)return;
    let code=String(d.code||'').toUpperCase().slice(0,8);
    if(code&&!rooms[code])return sock.emit('err','That table no longer exists. Open the site without the old link and create a new one.');
    if(!code){code=Math.random().toString(36).slice(2,7).toUpperCase();
      rooms[code]={code,names:[null,null,null,null],ids:[null,null,null,null],tokens:[],phase:'lobby',score:[0,0],bags:[0,0],target:d.target===300?300:500,pen:!!d.pen,msg:''}}
    const room=rooms[code],token=String(d.token);
    let seat=room.tokens.indexOf(token);
    if(seat<0)seat=room.names.indexOf(null);
    if(seat<0)seat=room.names.findIndex((n,i)=>!room.ids[i]&&n===String(d.name).slice(0,14));
    if(seat<0)return sock.emit('err','This table is full.');
    r=room;s=seat;r.tokens[s]=token;r.ids[s]=sock.id;r.names[s]=String(d.name||'Player').slice(0,14);
    if(r.phase==='lobby'&&r.ids.every(Boolean))newGame(r);
    send(r);
  });
  sock.on('bid',n=>{
    if(!r||r.phase!=='bid'||r.turn!==s||!Number.isInteger(n)||n<0||n>13)return;
    r.bids[s]=n;r.turn=next(s);r.msg='';
    if(r.bids.every(b=>b!==null)){r.phase='play';r.turn=next(r.dealer)}
    send(r);
  });
  sock.on('play',c=>{
    if(!r||!r.hands||!legal(r,s).includes(c))return;
    r.hands[s]=r.hands[s].filter(x=>x!==c);r.trick.push({s,c});
    if(suit(c)==='S')r.broken=true;
    if(r.trick.length<4){r.turn=next(s);return send(r)}
    const lead=suit(r.trick[0].c),val=p=>suit(p.c)==='S'?100+rank(p.c):suit(p.c)===lead?rank(p.c):0;
    const win=r.trick.reduce((a,b)=>val(b)>val(a)?b:a).s;
    r.turn=-1;send(r);
    setTimeout(()=>{r.tricks[win]++;r.played++;r.trick=[];r.turn=win;if(r.played===13)score(r);send(r)},1600);
  });
  sock.on('tram',()=>{
    if(!r||!r.hands||!canTram(r,s))return;
    r.tricks[s]+=r.hands[s].length;r.hands=[[],[],[],[]];score(r);send(r);
  });
  sock.on('rematch',()=>{if(r&&r.phase==='over'){r.msg='';newGame(r);send(r)}});
  sock.on('disconnect',()=>{
    if(!r||r.ids[s]!==sock.id)return;
    r.ids[s]=null;
    if(r.phase==='lobby'){r.names[s]=null;r.tokens[s]=undefined}
    send(r);
    const room=r;
    setTimeout(()=>{if(!room.ids.some(Boolean))delete rooms[room.code]},30*60000);
  });
});
http.listen(process.env.PORT||3000,()=>console.log('Spades on http://localhost:'+(process.env.PORT||3000)));
