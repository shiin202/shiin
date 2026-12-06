const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const pc = fs.readFileSync('src/remote.js', 'utf8');
const mobile = fs.readFileSync('android/app/src/main/assets/www/app.js', 'utf8');
const get = (src, from, to) => { const a=src.indexOf(from), b=src.indexOf(to,a); assert(a>=0 && b>a, 'Trecho ausente: '+from); return src.slice(a,b); };
let now=0, tick, cleared=0, finished=[];
const c={host:null,performance:{now:()=>now},setInterval:f=>(tick=f,55),clearInterval:()=>cleared++,endHost:(...args)=>{finished.push(args);c.host=null}};
vm.createContext(c);vm.runInContext(get(pc,'function beginHostWatchdog(', 'function endHost('),c);
const h={lastSeen:0};c.host=h;c.beginHostWatchdog(h);now=8000;tick();assert.equal(finished.length,0);h.lastSeen=7500;now=15000;tick();assert.equal(finished.length,0);now=15501;tick();assert.equal(finished.length,1);assert.equal(finished[0][1],true);tick();assert.equal(finished.length,1);assert.equal(cleared,1);
console.log('OK: inatividade encerra somente a sessão correta e permite retomada protegida');
let listeners={},ended=[],sent=[];const mob={sess:{conn:{send:x=>sent.push(x)}},endSession:(...a)=>ended.push(a),window:{addEventListener:(n,f)=>listeners[n]=f}};vm.createContext(mob);vm.runInContext(get(mobile,'window.shiinCloseForBackground =', '// ───────── Imagem:'),mob);listeners.pagehide();assert.equal(sent[0].t,'bye');mob.window.shiinCloseForBackground();assert.equal(ended[0][0],false);mob.sess=null;mob.window.shiinCloseForBackground();assert.equal(ended.length,1);console.log('OK: fechamento do celular avisa o host sem atuar quando não há sessão');
assert(pc.includes("host && host.tok === d.resume && host.conn.peer === conn.peer"),'Retomada deve exigir token e mesmo peer');
console.log('OK: retomada automática continua exigindo token e mesmo peer');
// Somente mensagens da conexão autenticada podem renovar o relógio da sessão.
let clock=100, handled=0;const owner={peer:'shiin-v1-123',open:true,on(k,f){this[k]=f},send(){},close(){}};
const outsider={peer:'shiin-v1-456',open:true,on(k,f){this[k]=f},send(){},close(){}};
const c3={host:{conn:owner,lastSeen:10},pendingHost:null,pendingPromptCancel:null,resumeTok:null,performance:{now:()=>clock},hostData:()=>handled++,fmtId:x=>x,PREFIX:'shiin-v1-',log(){},toast(){},setTimeout:()=>1,clearTimeout(){},$(){return {hidden:true}},String};
vm.createContext(c3);vm.runInContext(get(pc,'function onIncoming(conn)', 'function askPermission('),c3);c3.onIncoming(owner);c3.onIncoming(outsider);outsider.data({t:'ping'});assert.equal(c3.host.lastSeen,10);assert.equal(handled,0);owner.data({t:'ping'});assert.equal(c3.host.lastSeen,100);assert.equal(handled,1);console.log('OK: somente a conexão ativa renova o prazo');
// Um pedido fechado antes de aceitar não deve deixar a janela presa.
let ui={'#reqName':{},'#reqId':{},'#reqModal':{hidden:true},'#reqBar':{style:{}},'#reqYes':{},'#reqNo':{}};
let asked=0;const c4={host:null,pendingHost:null,pendingPromptCancel:null,resumeTok:null,performance:{now:()=>0},fmtId:x=>x,PREFIX:'shiin-v1-',log(){},toast(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame(){},Audio:function(){return {play(){}}},shiin:{remoteRequest(){}},go(){},acceptHost(){asked++},hostData(){},endHost(){},$:(key)=>ui[key]||{},String};
vm.createContext(c4);vm.runInContext(get(pc,'function onIncoming(conn)','async function acceptHost('),c4);const q={peer:'shiin-v1-123',open:true,on(k,f){this[k]=f},send(){},close(){this.open=false;this.closeHandler?.()},closeHandler:null};q.on=function(k,f){if(k==='close')this.closeHandler=f;else this[k]=f};c4.onIncoming(q);q.data({t:'hello',name:'Teste'});assert.equal(ui['#reqModal'].hidden,false);q.close();assert.equal(ui['#reqModal'].hidden,true);assert.equal(c4.pendingHost,null);assert.equal(asked,0);console.log('OK: pedido fechado libera a janela de aceitação');
