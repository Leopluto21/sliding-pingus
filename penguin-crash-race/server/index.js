import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';

const app = express();
app.use(cors());
app.use(express.json());
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3001;
const ADMIN_PASSWORD = 'Leopluto_2004';
const COLORS = ['rocky','frosty','dash','sunny'];
const START_BALANCE = 1000;
const BET_SECONDS = 8;

const players = new Map();
let roundId = Math.floor(Math.random()*1_000_000);
let phase = 'betting';
let phaseStart = Date.now();
let crashPoints = {};
let multipliers = Object.fromEntries(COLORS.map(c=>[c,0]));
let crashed = Object.fromEntries(COLORS.map(c=>[c,false]));
let bets = [];
let history = [];
let stats = { totalBets:0, totalVolume:0, houseProfit:0, rounds:0, highestWin:0, highestMultiplier:0 };

function player(id){
  if(!players.has(id)) players.set(id,{id,name:`Player-${id.slice(0,4)}`,balance:START_BALANCE,wagered:0,won:0,lost:0,hits:0,hitStakes:[]});
  return players.get(id);
}
function crashPoint(){
  // house-edge style distribution, capped for stability
  const edge = 0.94;
  const r = Math.max(0.01, Math.random());
  return Math.min(50, Math.max(0.35, edge / r));
}
function startBetting(){
  roundId++;
  phase='betting'; phaseStart=Date.now(); bets=[];
  multipliers=Object.fromEntries(COLORS.map(c=>[c,0]));
  crashed=Object.fromEntries(COLORS.map(c=>[c,false]));
  crashPoints=Object.fromEntries(COLORS.map(c=>[c,crashPoint()]));
  emitState();
  setTimeout(startSliding, BET_SECONDS*1000);
}
function startSliding(){
  phase='sliding'; phaseStart=Date.now(); stats.rounds++; emitState();
}
function endRound(){
  const best = COLORS.reduce((a,c)=>crashPoints[c] > crashPoints[a] ? c : a, COLORS[0]);
  history.unshift(...COLORS.map(c=>({c,m:crashPoints[c],win:c===best})).sort((a,b)=>b.m-a.m).slice(0,1));
  history = history.slice(0,16);
  for(const b of bets){
    const p = player(b.playerId);
    if(!b.cashtime && !b.lost){ b.lost=true; p.lost += b.amount; stats.houseProfit += b.amount; }
    if(b.penguin===best){
      p.hits++; p.hitStakes.push(b.amount);
      if(p.hits>=3){
        const bonus = p.hitStakes.slice(-3).reduce((x,y)=>x+y,0)/3;
        p.balance += bonus; p.won += bonus; stats.houseProfit -= bonus; p.hits=0; p.hitStakes=[];
      }
    }
  }
  emitState();
  setTimeout(startBetting, 3000);
}
function emitState(){
  io.emit('state', { roundId, phase, phaseStart, betSeconds:BET_SECONDS, multipliers, crashed, bets, history, players:[...players.values()], stats });
}
setInterval(()=>{
  if(phase!=='sliding') return;
  const t=(Date.now()-phaseStart)/1000;
  for(const c of COLORS){
    if(crashed[c]) continue;
    const m = +(Math.pow(1.22,t)-1).toFixed(2);
    multipliers[c]=m;
    stats.highestMultiplier=Math.max(stats.highestMultiplier,m);
    if(m >= crashPoints[c]) crashed[c]=true;
  }
  emitState();
  if(COLORS.every(c=>crashed[c])) endRound();
}, 50);

io.on('connection', socket=>{
  const p = player(socket.id);
  socket.emit('me', p); emitState();
  socket.on('setName', name=>{ p.name=String(name||p.name).slice(0,20); emitState(); });
  socket.on('bet', ({penguin,amount})=>{
    amount = Math.max(1, Math.floor(Number(amount)||0));
    if(phase!=='betting' || !COLORS.includes(penguin) || p.balance<amount) return;
    p.balance-=amount; p.wagered+=amount; stats.totalBets++; stats.totalVolume+=amount;
    bets.push({id:crypto.randomUUID(),playerId:p.id,playerName:p.name,penguin,amount,cashed:false,cashtime:0,payout:0,lost:false});
    emitState();
  });
  socket.on('cashout', betId=>{
    const b = bets.find(x=>x.id===betId && x.playerId===p.id);
    if(!b || phase!=='sliding' || b.cashed || crashed[b.penguin]) return;
    const m = multipliers[b.penguin];
    const payout = +(b.amount*m).toFixed(2);
    b.cashed=true; b.cashtime=m; b.payout=payout; p.balance += payout; p.won += payout; stats.highestWin=Math.max(stats.highestWin,payout); stats.houseProfit -= (payout-b.amount);
    emitState();
  });
  socket.on('adminAdjust', ({password,playerId,amount})=>{
    if(password!==ADMIN_PASSWORD) return;
    const target = players.get(playerId); if(!target) return;
    target.balance += Number(amount)||0; emitState();
  });
});
app.get('/health',(req,res)=>res.json({ok:true}));
httpServer.listen(PORT,()=>{ startBetting(); console.log(`server:${PORT}`); });
