import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { startServer } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await startServer(0);
const browser = await chromium.launch({channel:'msedge', headless:true,args:['--disable-gpu']});
const url = 'http://127.0.0.1:' + server.address().port + '/publicness/?no3d=1';
try {
 for (const [width,total] of [[375,8],[375,5],[1366,5]]) {
  const p = await browser.newPage({viewport:{width,height:width===375?812:768}, reducedMotion:'reduce',hasTouch:width===375});
  const errors = [];
  p.on('pageerror', e => errors.push(e.stack || e.message));
  p.setDefaultTimeout(30000);
  await p.addInitScript(()=>{window.__pbFast=true;});
  const loc = s => p.locator(s);
  const click = s => loc(s).evaluate(b=>{if(b.disabled)throw Error(b.id+' disabled'); b.click();});
  async function skip() {
   for(let i=0;i<12;i++){
    if(await loc('#goal-intro[open]').count()){
     if(await loc('#goal-intro').getAttribute('data-stage')==='true')await p.keyboard.press('Enter');
     else await click('#btn-goal-start');
    } else if(await loc('#learning-dialog[open]').count())await click('#btn-learning-continue');
    else if(await loc('#first-coach-close').isVisible())await click('#first-coach-close');
    else break;
   }
  }
  try {
   await p.goto(url+(total===8?'&seed=42':''));await click('#btn-start');await skip();
   assert.equal(await p.evaluate(()=>PB.App.s.config.phases.length),total);
   for(let phase=1;phase<=total;phase++){
    if(phase>1){await click('#btn-next-phase');await skip();}
    await loc('body[data-screen=plan]').waitFor();
    if(phase===1){
     await p.evaluate(()=>{PB.App.onNodeClick('F'); PB.App.onNodeClick('D');});
     const draft=()=>p.evaluate(()=>PB.App.s.draft);
     const before=await draft();assert.equal(before.buses[0].routeNum,1);
     await p.reload();await click('#btn-continue');await skip();assert.deepEqual(await draft(),before);
    }
    if(width===375 && total===5 && (phase===3||phase===4)){
      const kind=phase===3?'petition':'elder';
      if(phase===3){
        await p.setViewportSize({width:844,height:390});
        await loc('body.phone-l').waitFor();
        await loc('.new-stop .new-ring').first().waitFor({state:'attached',timeout:5500});
        assert.equal(await loc('.new-stop .new-ring').first().evaluate(n=>getComputedStyle(n).animationName),'none');
      }
      await loc('#decision-open').click();
      await loc(phase===3?'#petition-reflect':'#elder-keep').click();
      const field=loc('#'+kind+'-why');
      await field.fill('이동을 돕기 위해');
      if(phase===3){
        await p.setViewportSize({width:844,height:165});
        await loc('#fair-sheet.short-writing').waitFor();
        const rect=await field.boundingBox();
        assert.ok(rect.y>=44 && rect.y+rect.height<=165);
        await p.setViewportSize({width:375,height:812});
        await loc('body.phone-p').waitFor();
      }
      await loc('#decision-done').click();
      await loc('#decision-open[data-needed=false]').waitFor();
      await loc('#decision-open').click();
      assert.equal(await field.inputValue(),'이동을 돕기 위해');
      await loc('#decision-done').click();
      await loc('#btn-depart').waitFor();
    }
    await p.evaluate(()=>{
     const s=PB.App.s;
     for(const kind of PB.Choices.required(s)){
      PB.Choices.set(s,kind,'choice',PB.Choices.KINDS[kind].values[0]);
      PB.Choices.set(s,kind,'why','이동을 돕기 위해');
     }
     PB.App.render();
    });
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    assert.match(await loc('.dispatch-head').textContent(),new RegExp('배차 1대대기 '+phase+'대'));
    if(width===375 && phase>=3){
      assert.ok((await loc('#stage').boundingBox()).height>=300,'late-phase map needs room for station labels');
      assert.ok((await loc('.dispatch-head').boundingBox()).height<36,'dispatch counts fit a single row');
      await p.waitForTimeout(1250);
      if(phase===8){
        await loc('#stage.compact-network').waitFor();
        await loc('#service-board strong').first().waitFor();
        assert.equal(await loc('#map-people .map-person:visible').count(),0);
        assert.deepEqual(await p.evaluate(()=>{
          const stops=[...document.querySelectorAll('.net-stop circle:not(.tick):not(.new-ring)')];
          return [...document.querySelectorAll('.net-label')].filter(label=>{
            const r=label.getBoundingClientRect();
            return stops.some(stop=>{
              const b=stop.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
              return x>r.left && x<r.right && y>r.top && y<r.bottom;
            });
          }).map(label=>label.dataset.node);
        }),[]);
      }
      await p.screenshot({path:'publicness/tests/_shot-dispatch-'+width+'-'+total+'-'+phase+'.png',fullPage:true});
    }
    await p.evaluate(()=>{
      PB.Session.startRun(PB.App.s);
    });
    if(phase===total){
      await p.evaluate(()=>{
        const s=PB.App.s,wait=Object.values(PB.RunPace.waitingTable(s.current.result,s.config));
        const sums=Array.from(wait[0],(_,m)=>wait.reduce((a,row)=>a+row[m],0));
        s.runCursor=sums.indexOf(Math.max(...sums));
        window.__pbFast=false; PB.App.go('run');
      });
      await loc('#queue-summary').waitFor({timeout:4000});
      await p.evaluate(()=>{if(!PB.UI.runState().paused)document.querySelector('#run-pause').click();});
      const q=await p.evaluate(()=>{
        const s=PB.App.s,m=Math.floor(PB.UI.runState().tf);
        const table=PB.RunPace.waitingTable(s.current.result,s.config);
        const values=Object.values(table).map(row=>row[m]||0);
        return {total:values.reduce((a,b)=>a+b,0),peak:Math.max(...values),name:PB.UI.shortName('F'),f:table.F?.[m]||0};
      });
      assert.equal(await loc('#queue-summary strong').innerText(),'승차 대기 '+q.total+'명');
      const detail=()=>loc('#queue-summary span').innerText();
      const original=await detail();
      assert.ok(q.peak && original.includes(' '+q.peak+'명'),original);
      await p.evaluate(()=>PB.App.onNodeClick('F'));
      assert.equal(await detail(),q.name+' · '+q.f+'→'+q.f+'명');
      await p.evaluate(()=>PB.App.onNodeClick('F'));
      assert.equal(await detail(),original);
      await loc('#queue-summary button').click();
      assert.ok((await detail()).endsWith(q.peak+'→'+q.peak+'명'));
      if(phase===8){
        const tracked=await p.evaluate(()=>{
          const s=PB.App.s,m=Math.floor(PB.UI.runState().tf);
          const table=PB.RunPace.waitingTable(s.current.result,s.config);
          const peak=Math.max(...Object.values(table).map(row=>row[m]||0));
          return Object.keys(table).find(id=>table[id][m]===peak);
        });
        await click('#run-pause');
        await p.waitForFunction(n=>!document.querySelector('#queue-summary span').textContent.endsWith('→'+n+'명'),q.peak,{timeout:15000});
        const actual=await p.evaluate(id=>{
          if(!PB.UI.runState().paused)document.querySelector('#run-pause').click();
          const s=PB.App.s,m=Math.floor(PB.UI.runState().tf);
          return PB.RunPace.waitingTable(s.current.result,s.config)[id][m]||0;
        },tracked);
        assert.notEqual(actual,q.peak);
        assert.ok((await detail()).endsWith(q.peak+'→'+actual+'명'));
        await p.screenshot({path:'publicness/tests/_shot-queue-tracking.png',fullPage:true});
      }
      await loc('#queue-summary button').click();
      assert.equal(await loc('#queue-summary button').textContent(),'추적');
      await p.waitForTimeout(1000);
      await p.screenshot({path:'publicness/tests/_shot-queue-'+width+'-'+total+'.png',fullPage:true});
      await p.evaluate(()=>{PB.UI.stopRun();window.__pbFast=true;});
      // 운행이 멈춘 뒤 결과 화면 전환 전까지 관제 화면이 갱신되어도 안전해야 한다.
      await p.waitForTimeout(350);
    }
    await p.evaluate(()=>{
      const S=PB.Session,s=PB.App.s;
      // 도전 모드의 후반 화면도 매번 검사할 수 있도록 이 경로에서만 조기 계약 종료를 막는다.
      if(s.config.phases.length===8)s.current.metrics.costs.total=Math.max(0,s.current.metrics.costs.total);
      S.finishRun(s);PB.App.go('result');
    });
    await loc('#btn-next-phase').waitFor();
    if(width===375 && total===5 && phase===3){
      await p.setViewportSize({width:844,height:210});
      await loc('#note-ai-why').fill('학생들이 기다려서');
      await p.waitForTimeout(200);
      const field=await loc('#note-ai-why').boundingBox();
      assert.ok(field.y>=0 && field.y+field.height<=210,'result note stays visible');
      await loc('#note-ai-why').blur();
      await p.setViewportSize({width:375,height:812});
    }
    if(phase>1){
      assert.ok(await loc('#dispatch-trend').isVisible());
      assert.match(await loc('#dispatch-trend').innerText(),/도착률 .* → .*이동 요청/);
    }
    assert.equal(await p.evaluate(()=>PB.App.s.history.length),phase);
   }
   await click('#btn-next-phase');await skip();
   await loc('.cc-passport').waitFor();
   assert.match(await loc('.cc-award').innerText(),/마을버스 운영자/);
   await p.reload();await click('#btn-continue');await skip();await loc('.cc-passport').waitFor();
   await click('.cc-cta');await loc('.completion-certificate input').fill('테스트');
   assert.deepEqual(errors,[]);console.log('PASS',width,total);
  } catch(err) {console.log(errors,await loc('body').innerText().then(t=>t.slice(-450)));throw err;}
  finally{await p.close();}
 }
} finally {await browser.close();server.close();}
