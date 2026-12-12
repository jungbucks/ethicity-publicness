/* 결과 화면 배치(2026-11-01 단계 전 설명을 결과 화면으로) — 계산은 ui-result.js 원래 화면과 같고, 여기서는 순서만 다시 세운다.
 * 기본(펼치지 않은 상태) 순서:
 *  1. 한 줄 요약 + 큰 숫자 2개(도착률 · 이번 단계 수지, 숫자마다 라벨)
 *  2. 인물 카드(만족/불만족 + 구체적인 이유 한 줄, 누적 n/m · 기준 달성 불가, 누르면 작은 지도) — ui-result.js residentCard
 *  3. 이번 운행에서 생긴 일(돌발 수요·청원·긴급 조정, 시각, 최대 3줄)
 *  4. 다음 운행 목표: 실제 결과에 근거한 한 줄 + 두 가지 선택형 답(글쓰기·사례는 최종 회고로)
 *  3-1. AI라면?(2026-11-06): 이번 계획의 출처 + 다음 단계 입력으로 돌린 AI 제안 세 기준이 각각 무엇을 바꾸자고 하는지(aiCard)
 *  5. 「자세한 기록 보기」(두 점수·지역별·노선 이용·운행 기록·예상과 실제·생활권 표·주민·운행 중 들린 말(연속 반복 ×N)·재정) — 다음 단계 버튼은 아래 고정 바
 * 예전 단계 전 화면(성찰 ‘다음에는 누구의 이동을 살필까요?’·「마을이 달라졌어요」)은 없다. 그 선택은 실제 효과가 없어서(0단계 조사)
 * 여기 ‘생각해 보기’의 두 가지 답이 되었고, 고른 답(s.choices[단계])은 다음 단계 지도 HUD의 ‘이번 목표’로만 보인다(계산에는 쓰지 않음). */
(function(root){
 'use strict';var PB=root.PB,S=PB.Session,original=PB.UI.result;
 function el(t,a,x){return PB.App.el(t,a,x);}
 function q(panel,sel){return panel.querySelector(sel);}
 // 이번 운행에서 생긴 일(시각순): 돌발 수요·청원·운행 중 노선 고치기(2026-11-09, 예전 저장본은 긴급 조정 줄)
 function events(App,s,h){
  var out=[];
  if(h.event&&h.event.type==='demand'){var od=PB.Demand.directional(s.config,h.phase)[h.event.odIndex];if(od)out.push({t:h.event.t,text:App.clock(h.event.t)+' · '+App.nodeName(od.o)+'→'+App.nodeName(od.d)+' 요청이 12건 늘었어요(추가 수요).'});}
  if(h.petition)out.push({t:h.petition.t,text:App.clock(h.petition.t)+' · '+App.nodeName(h.petition.zone)+' 주민 청원 · '+PB.UI.petitionCount(App,h.petition)+'.'+(PB.Choices.list(s).some(function(p){return p.phase===h.phase&&p.answer<=s.config.phases.length;})?' 다음 단계 계획에서 이 청원에 답해요.':(function(){var u=PB.Choices.unanswered?PB.Choices.unanswered(s).filter(function(p){return p.phase===h.phase;})[0]:null;return !u?'':u.last?' 마지막 단계라 이 청원은 다음 학기로 넘어가요(보고서에 ‘다음 학기로 넘어간 청원’으로 적혀요).':' 이번 학기에는 이 청원에 답하는 차례가 없어요. 다음 계획에 참고해 보세요(보고서에 ‘답할 차례가 없던 청원’으로 적혀요).';})())});/* 2026-11-12 랜덤 검토 4번 · 2026-11-24 P1-2: 학생이 안 한 것처럼 들리지 않게 */
  (s.emergencyLog||[]).filter(function(a){return a.phase===s.phase;}).forEach(function(a){out.push({t:a.at,text:App.clock(a.at)+' · 긴급 조정 · '+(a.busId==null?'변경 없이 계속':'버스 한 대 → '+PB.Names.route(a.routeNum))});});
  (s.midChanges||[]).filter(function(c){return c.phase===s.phase;}).forEach(function(c){out.push({t:c.at,text:PB.UI.midLine(App,c)});});
  return out.sort(function(a,b){return a.t-b.t;});
 }
 // 운행 중 들린 말: 같은 사람(주민)·같은 문장이 연속이면 한 줄로 ×N
 function bubbles(App,s){
  var cfg=s.config,list=PB.Narrative.bubbles(s.current.result,cfg,cfg.bus.window).map(function(b){return {t:b.t,node:b.node,text:b.text,who:b.residentId?cfg.residents.filter(function(r){return r.id===b.residentId;})[0].name:'주민'};});
  var ul=el('ul',{id:'bubble-replay','class':'feed'});
  PB.Narrative.mergeRepeats(list,function(b){return b.who+'|'+b.text;}).forEach(function(g){
   var nodes=[];list.slice(list.indexOf(g.item),list.indexOf(g.last)+1).forEach(function(b){if(nodes.indexOf(b.node)<0)nodes.push(b.node);});
   var li=el('li',null,App.clock(g.item.t)+(g.count>1?'~'+App.clock(g.last.t):'')+' · '+g.item.who+'('+nodes.map(App.nodeName).join('·')+'): “'+g.item.text+'”'+(g.count>1?' ×'+g.count:''));
   if(g.count>1)li.dataset.count=g.count;ul.appendChild(li);
  });
  if(!ul.children.length)ul.appendChild(el('li',null,'기록된 말이 없어요.'));
  return ul;
 }
 /* AI라면?(2026-11-06 P0-2) — AI 없이 직접 푼 학생도 AI의 판단을 보게. 계산은 계획 화면 ‘AI 제안’과 같은 함수(Advisor.recommend·Session.previewRec·expected)이고,
  * 입력은 다음 단계 계획 화면과 같은 사본(Session.plannedNext)이다(2026-11-11부터 후보 노선은 이번 단계에 보이는 정류장으로만 — 다음 단계에 새 정류장이 생기면 그 계획 화면의 제안과 달라질 수 있다). 결과 화면에 들어올 때 한 번만 계산해 s.aiCards[단계]에 둔다 */
 var AI_GOALS=[{id:'time',name:'빠른 이동'},{id:'reach',name:'소외 지역 연결'},{id:'profit',name:'수익'}],AI_PICK={many:'time',longest:'reach'},aiJob=null;
 function planSig(plan){return plan.buses.map(function(b){return b.route?b.route.nodes.join('-'):'쉬기';}).sort().join('|');}
 /* 출처 한 줄 + 실제로 적용한 AI 기준(goal, 없으면 null — ‘내가 고른 기준’ 표시는 이것이 있을 때만, 2026-11-11 플레이테스트 2) */
 function planOrigin(s,h){
  var plan=s.current&&s.current.plan,rec=s.lastRec,entry=(s.goalHistory||[]).filter(function(e){return e.phase===h.phase;})[0],goal=entry&&AI_GOALS.filter(function(g){return g.id===entry.goal;})[0],own={text:'이번 계획은 직접 만들었어요.',goal:null};
  if(!plan||!rec||!rec.plan||!entry||entry.action!=='accept'||!goal)return own;
  if(planSig(plan)===planSig(rec.plan))return {text:'이번 계획은 AI ‘'+goal.name+'’ 제안을 적용했어요.',goal:goal.id};
  var mine=planSig(plan).split('|').filter(function(x){return x!=='쉬기';}),kept=planSig(rec.plan).split('|').filter(function(x){return mine.indexOf(x)>=0;});
  return kept.length?{text:'이번 계획은 AI ‘'+goal.name+'’ 제안을 적용했어요(일부 고침 포함).',goal:goal.id}:own;
 }
 function planSource(s,h){return planOrigin(s,h).text;}
 function changeText(App,c){
  var N=PB.Narrative.josa,name=App.nodeName,R=PB.Names.route;
  if(c.type==='addRoute'){var ns=c.nodes,loop=ns.length>2&&ns[0]===ns[ns.length-1];return loop?N(ns.slice(0,-1).map(name).join('·'),'을를')+' 도는 순환 노선을':N(name(ns[0]),'과와')+' '+N(name(ns[ns.length-1]),'을를')+' 잇는 노선을';}
  if(c.type==='delRoute')return R(c.num)+'을 없애는 것을';
  if(c.type==='addStop')return R(c.num)+'에 '+name(c.node)+' 정류장을 더하는 것을';
  if(c.type==='delStop')return R(c.num)+'에서 '+name(c.node)+' 정류장을 빼는 것을';
  if(c.type==='moveBus')return N(R(c.num),'으로')+' 버스 한 대를 옮기는 것을';
  if(c.type==='lease')return '버스를 한 대 빌리는 것을';
  return '지금 노선을 그대로 두는 것을';
 }
 function aiRate(m,ids){var N=0,done=0;ids.forEach(function(id){var z=m.zones[id];if(z&&z.N){N+=z.N;done+=z.N*z.rate;}});return N?done/N:0;}
 /* 2026-11-11 플레이테스트 2:
  *  · 화살표 앞 숫자(A)는 어느 기준이든 같은 값 = 내 계획을 그대로 둘 때의 (다음) 단계 전체 예상 도착률. 특정 지역 도착률·수지는 대상을 적어 뒤에 덧붙인다.
  *  · nodes = 추천 계획이 지나는 정류장(검사용) — 모두 이번 단계에 보이는 정류장이어야 한다(aiCompute가 allowNodes로 좁힘) */
 function aiRow(App,base,before,rec,g){
  var pv=S.previewRec(base,rec),after=S.expected(pv),change=changeText(App,S.planChange(base,pv)),tg=rec.targets||[],names=tg.map(App.nodeName).join('·'),F=PB.Metrics.fmtRate;
  /* 2026-11-18 P1-5: 소외 지역 이름은 Session.underserved와 같은 목록(rec.targets) — 다음 단계 것임을 밝힌다(‘다음 운행 목표’의 같은 줄과 같은 이름) */
  var next=base.phase>App.s.phase?'다음 단계 ':'';
  var aim=g.id==='time'?'도착 시간을 줄이려고':g.id==='reach'?(names?next+'‘소외 지역’('+names+')의 도착률을 높이려고':'소외 지역의 도착률을 높이려고'):'수지를 키우려고';
  /* 2026-11-18 P1-6: 화살표 앞 숫자의 뜻을 문장에 — 결과 카드의 이번 단계 도착률과 다른 숫자(다음 단계에 지금 노선 그대로)라 헷갈렸다. 이번 단계에 빌린 버스는 다음 단계에 반납돼 빠지므로 그때는 덧붙임 */
  var leased=next&&App.s.current&&App.s.current.plan&&App.s.current.plan.buses.some(function(b){return b.leased;});
  var total=(next?'다음 단계에 지금 노선을 그대로 두면':'지금 노선을 그대로 두면')+(leased?'(빌린 버스 반납 반영)':'')+' 도착률 '+F(before.arrivalRate)+' → AI 제안 '+F(after.arrivalRate);
  var extra=g.id==='reach'&&names?names+' 도착률 '+F(aiRate(before,tg))+' → '+F(aiRate(after,tg)):g.id==='profit'?'예상 수지 '+App.won(before.costs.total)+' → '+App.won(after.costs.total):'';
  var nodes=[];rec.plan.buses.forEach(function(b){if(b.route)b.route.nodes.forEach(function(n){if(nodes.indexOf(n)<0)nodes.push(n);});});
  return {goal:g.id,name:g.name,sig:planSig(rec.plan),aim:aim,change:change,num:total+(extra?' · '+extra:''),total:total,base:F(before.arrivalRate),nodes:nodes.sort(),targets:tg.slice()};
 }
 var AI_CARD_V=4;/* 3 = 2026-11-18 소외 지역 문장, 4 = 화살표 앞 숫자의 뜻 *//* 저장된 카드 모양(s.aiCards) — 다르면 다시 계산 */
 function aiCompute(App,s,h,key){
  return new Promise(function(go){setTimeout(go,0);}).then(function(){
   /* 수요는 다음 단계 것(plannedNext)이지만 후보 노선은 이번 단계에 보이는 정류장으로만 — 아직 지도에 없는 정류장을 추천하지 않는다 */
   var base=S.plannedNext(s),before=S.expected(base),rows=[],vis=S.visibleNodeIds(s),origin=planOrigin(s,h);
   return AI_GOALS.reduce(function(p,g){return p.then(function(){return PB.Advisor.recommend(S.revealed(base,{allowNodes:vis}),g.id);}).then(function(rec){rows.push(aiRow(App,base,before,rec,g));});},Promise.resolve()).then(function(){
    return {key:key,v:AI_CARD_V,source:origin.text,applied:origin.goal,visible:vis,rows:rows,same:rows.every(function(r){return r.sig===rows[0].sig;})};
   });
  });
 }
 /* 고른 목표의 추천 한 줄과 접힌 세 기준 비교. 계산 캐시를 그대로 읽는다.
  * 표시 둘(2026-11-11): ‘내가 고른 기준’ = 이번 계획에 실제로 적용한 AI 제안의 기준(card.applied)일 때만 / ‘내 목표와 가까운 기준’ = 결과 화면에서 고른 목표(many→빠른 이동, longest→소외 지역 연결)에 대응시킨 것.
  * 아무것도 고르지 않았으면 표시 없이 요약 줄만 ‘빠른 이동’ 기준으로 보인다 */
 function aiMark(sec,choice){
  if(!sec._aiCard)return;
  var s=sec._aiSession,card=sec._aiCard,near=AI_PICK[choice]||AI_PICK[(s.choices||{})[sec._aiPhase-1]]||null,applied=card.applied||null;
  /* 2026-11-18 P1-5: ‘내 목표와 가까운 기준’은 실제 목표 지역(다음 운행 목표의 살펴볼 곳)을 다루는 소외 지역 제안에만 — 그곳이 그 제안의 소외 지역에 없으면 표시하지 않는다 */
  if(near==='reach'){var pick=thinkPick(s,sec._aiPhase),rr=card.rows.filter(function(r){return r.goal==='reach';})[0];if(!pick||!rr||(rr.targets||[]).indexOf(pick)<0)near=null;}
  var goal=near||applied||'time';
  var r=card.rows.filter(function(r){return r.goal===goal;})[0]||card.rows[0];q(sec,'#result-ai-summary').textContent='['+r.name+'] AI는 '+r.change+' 추천해요. ('+r.num+')';
  sec.querySelectorAll('[data-goal]').forEach(function(li){var on=li.dataset.goal===near,mine=li.dataset.goal===applied,t1=li.querySelector('.ai-picked-tag'),t2=li.querySelector('.ai-applied-tag');li.classList.toggle('ai-picked',on);li.classList.toggle('ai-applied',mine);if(t1)t1.hidden=!on;if(t2)t2.hidden=!mine;});
 }
 function aiPaint(sec,card,s,h,last){
  var body=q(sec,'#result-ai-body');body.textContent='';sec._aiCard=card;sec._aiSession=s;sec._aiPhase=h.phase;body.appendChild(el('p',{id:'result-ai-summary'}));var box=el('details',{id:'result-ai-more'});box.appendChild(el('summary',null,'AI 비교 더 보기'));body.appendChild(box);box.appendChild(el('p',{id:'result-ai-source'},card.source));
  var ul=el('ul',{id:'result-ai-rows','class':'plain'});
  if(card.same)box.appendChild(el('p',{id:'result-ai-same','class':'note'},'이번에는 세 기준의 추천이 같았어요.'));
  card.rows.forEach(function(r){var li=el('li',{'data-goal':r.goal});li.appendChild(el('b',null,'['+r.name+'] '));li.appendChild(document.createTextNode('AI는 '+r.aim+' '+r.change+' 추천해요. ('+r.num+')'));
   [['ai-applied-tag','내가 고른 기준'],['ai-picked-tag','내 목표와 가까운 기준']].forEach(function(x){var tag=el('span',{'class':x[0]+' ai-tag'},x[1]);tag.hidden=true;li.appendChild(tag);});ul.appendChild(li);});
  box.appendChild(ul);
  box.appendChild(el('p',{'class':'note',id:'result-ai-note'},'AI 추천은 정답이 아니라, 무엇을 중요하게 보느냐에 따라 달라져요. 예상 수치는 '+(last?'이번':'다음')+' 단계 기본 수요 기준이고, 화살표 앞은 내 계획을 그대로 둘 때예요.'+(last?'':' AI는 지금 지도에 있는 정류장만 썼어요.')));
  aiMark(sec,(s.choices||{})[h.phase]);
 }
 function thinkPick(s,phase){var h=(s.history||[]).filter(function(x){return x.phase===phase;})[0];if(!h||!s.current||!s.current.result)return null;try{return PB.Narrative.thinkFocus(s.config,h.phase,s.current.result.passengers,h.scores&&h.scores.mobility,{}).pick;}catch(e){return null;}}
 function nextBusy(on){
  var b=document.querySelector('#btn-next-phase'),t=document.querySelector('#ai-busy-next');
  if(!on){if(t)t.remove();return;}
  if(!b||t)return;
  t=el('span',{id:'ai-busy-next','class':'ai-busy-next',role:'status'},'AI라면? 계산 중…');b.insertAdjacentElement('afterend',t);
 }
 function aiCard(App,s,h,last){
  var sec=el('section',{id:'result-ai','class':'result-ai','aria-labelledby':'result-ai-h'});sec.appendChild(el('h3',{id:'result-ai-h'},'AI라면?'));
  var box=el('div',{id:'result-ai-body'});sec.appendChild(box);sec.appendChild(aiNote(s,h));
  var key=planSig(s.current.plan)+'#'+h.metrics.arrived,saved=(s.aiCards||{})[h.phase];
  if(saved&&saved.key===key&&saved.v===AI_CARD_V){aiPaint(sec,saved,s,h,last);return sec;}
  box.appendChild(el('p',{'class':'note',role:'status',id:'result-ai-wait'},'AI가 세 기준으로 다시 짜 보고 있어요.'));
  if(!aiJob||aiJob.key!==key||aiJob.s!==s)aiJob={key:key,s:s,run:aiCompute(App,s,h,key)};
  /* 2026-11-24 플레이테스트 P2-8: 계산하는 동안 ‘N단계로’ 버튼 옆에 작은 진행 표시(카드가 화면 아래라 안 보여도 기다리는 중인 줄 알게). 끝나면(실패해도) 없앤다 */
  var job=aiJob;setTimeout(function(){if(aiJob===job&&!job.done)nextBusy(true);},0);
  aiJob.run.then(function(){job.done=true;nextBusy(false);},function(){job.done=true;nextBusy(false);});
  aiJob.run.then(function(card){
   if(App.s!==s)return;s.aiCards=s.aiCards||{};s.aiCards[h.phase]=card;if(s.stage==='result'&&s.phase===h.phase)App.save();
   var now=document.querySelector('#result-ai');if(now&&s.stage==='result'&&s.phase===h.phase)aiPaint(now,card,s,h,last);
  }).catch(function(){var w=document.querySelector('#result-ai-wait');if(w)w.textContent='이번에는 AI 제안을 계산하지 못했어요. 다음 단계 계획 화면에서 다시 볼 수 있어요.';});
  return sec;
 }
 function think(App,s,h,last){
  var sec=el('section',{id:'result-think','class':'result-think','aria-labelledby':'result-think-h','data-phase':h.phase});
  sec.appendChild(el('h3',{id:'result-think-h'},'다음 운행 목표'));
  var prev=s.history[s.history.length-2];
  if(prev && prev.metrics.arrivalRate!=null && h.metrics.arrivalRate!=null){
   var trend=el('div',{id:'dispatch-trend','class':'callout'});
   var before=prev.metrics, now=h.metrics, rate=PB.Metrics.fmtRate;
   trend.appendChild(el('strong',null,'지난 단계 → 이번 단계'));
   trend.appendChild(el('p',null,'도착률 '+rate(before.arrivalRate)+' → '+rate(now.arrivalRate)+' · 이동 요청 '+before.N+'건 → '+now.N+'건'));
   var oldZones=prev.scores && prev.scores.mobility, newZones=h.scores && h.scores.mobility;
   if(oldZones && oldZones.zones && newZones && newZones.zones){
    var id=PB.Narrative.thinkFocus(s.config,prev.phase,[],oldZones).pick;
    var a=oldZones.zones[id], b=newZones.zones[id];
    if(id && a && a.N && b && b.N)trend.appendChild(el('p',null,'지난번에 살펴본 '+App.nodeName(id)+' 출발 · 도착 '+a.done+'/'+a.N+'건 → '+b.done+'/'+b.N+'건'));
   }
   sec.appendChild(trend);
  }
  var unseen=null;try{unseen=PB.UI.fairness&&PB.UI.fairness.seenStats?PB.UI.fairness.seenStats(s,h):null;}catch(e){unseen=null;}/* AI가 못 본 곳(2026-11-11): ‘AI가 본 이동과 실제 이동’ 카드와 같은 값 */
  var focus=PB.Narrative.thinkFocus(s.config,h.phase,s.current.result.passengers,h.scores&&h.scores.mobility,{unseen:unseen});if(focus.bridge)sec.appendChild(el('p',{'class':'think-bridge',id:'think-bridge'},focus.bridge));
  /* 2026-11-18 P1-5: AI가 다음 단계에 챙기는 ‘소외 지역’ — 계획 화면 AI 패널·‘AI라면?’과 같은 목록(Session.underserved) */
  var zs=[];try{zs=S.underserved(s);}catch(e){zs=[];}if(zs.length)sec.appendChild(el('p',{'class':'note',id:'think-underserved'},(last?'':'다음 단계 ')+'AI의 ‘소외 지역’은 '+PB.Narrative.josa(zs.map(App.nodeName).join('·'),'이에요')+'. 사람이 정해 둔 지역과 탑승 기록이 가장 적은 지역이에요.'));/* P0-4·11-05 P0-3: 이번 결과로 고른 연결 문장(첫 줄 = 자세히의 가장 많이 남은 곳) */
  // 두 가지 선택형 답 — 자유 서술(reflections)과 따로 저장(고르면 글이 지워지던 문제 고침)
  var box=el('fieldset',{id:'think-choice','class':'think-choice'});box.appendChild(el('legend',null,last?'다음 학기라면 누구의 이동을 먼저 살필까요?':'다음에는 누구의 이동을 살필까요?'));
  var row=el('div',{'class':'think-options'});
  Object.keys(S.CHOICES).forEach(function(k){
   var b=el('button',{type:'button','class':'btn think-option','data-choice':k,'aria-pressed':String((s.choices||{})[h.phase]===k)},S.CHOICES[k]);
   b.addEventListener('click',function(){s.choices=s.choices||{};if(s.choices[h.phase]===k)delete s.choices[h.phase];else s.choices[h.phase]=k;row.querySelectorAll('.think-option').forEach(function(n){n.setAttribute('aria-pressed',String(s.choices[h.phase]===n.dataset.choice));});var ai=document.querySelector('#result-ai');if(ai)aiMark(ai,s.choices[h.phase]);PB.App.save();});
   row.appendChild(b);
  });
  box.appendChild(row);if(!last)box.appendChild(el('p',{'class':'note'},'고른 답은 다음 단계 지도 위에 ‘이번 목표’로 보여요.'));sec.appendChild(box);
  sec.appendChild(myNote(s,h));
  return sec;
 }
 /* 2026-11-09 테스터 6번(6-A): 단계별 생각 쓰기 — 문장 틀 빈칸(비워도 됨, 점수·진행과 상관없음). 입력마다 s.stageNotes[단계]에 저장(js/stage-notes.js), 다시 그리면 그대로.
  * 학생은 낱말만 쓰고 뒤 조사(을/를·이/가)는 쓴 낱말에 맞춰 바뀐다. 마지막 엔딩 보고서에 문장으로 모인다 */
 function noteBox(id,title){var box=el('div',{id:id,'class':'think-note',role:'group','aria-labelledby':id+'-h'});box.appendChild(el('h4',{id:id+'-h'},title));box.appendChild(el('p',{'class':'note'},'빈칸을 채워 보세요. 비워도 괜찮아요. 점수와는 상관없어요.'));return box;}
 function noteSaved(box,ok){var st=box.querySelector('.note-saved');if(st)st.textContent=PB.App.savedText(ok);}/* 성공했을 때만 성공 문구(2026-11-10 검토 3번, 문구는 App.savedText 한 곳) */
 function blank(s,h,box,field,id,label,kind,max){
  var NT=PB.StageNotes,inp=el('input',{type:'text',id:id,'class':'note-blank'+(kind?'':' note-reason'),maxlength:String(max||40),autocomplete:'off','aria-label':label,placeholder:kind?'누구·무엇':'짧게'});
  inp.value=NT.get(s,h.phase)[field];var frag=document.createDocumentFragment();frag.appendChild(inp);
  /* 2026-11-11 플레이테스트 11: 빈칸이 비어 있으면 뒤 조사를 보이지 않는다(‘AI는 을(를) 바꾸자고 했다’처럼 틀이 그대로 읽히던 것). 낱말을 쓰면 그 받침에 맞는 조사가 붙는다 */
  var josaOf=function(){return inp.value.trim()?NT.particle(inp.value,kind):'';},js=kind?el('span',{id:id+'-josa','class':'note-josa'},josaOf()):null;if(js)frag.appendChild(js);
  inp.addEventListener('input',function(){NT.set(s,h.phase,field,inp.value);if(js)js.textContent=josaOf();noteSaved(box,PB.App.save());});
  return frag;
 }
 function line(parts){var p=el('p',{'class':'note-line'});parts.forEach(function(x){p.appendChild(typeof x==='string'?document.createTextNode(x):x);});return p;}
 function myNote(s,h){
  var box=noteBox('think-note','내 생각 남기기');
  box.appendChild(line(['이번에 나는 ',blank(s,h,box,'kept','note-kept','먼저 챙긴 사람이나 것','을를'),' 먼저 챙겼다.']));
  box.appendChild(line(['그 대신 ',blank(s,h,box,'lost','note-lost','손해를 본 사람이나 것','이가'),' 손해를 봤다.']));
  box.appendChild(el('p',{'class':'note note-saved',role:'status'}));return box;
 }
 function aiNote(s,h){
  var NT=PB.StageNotes,box=noteBox('ai-note','AI 제안에 대한 내 생각');
  box.appendChild(line(['AI는 ',blank(s,h,box,'aiWhat','note-ai-what','AI가 바꾸자고 한 것','을를'),' 바꾸자고 했다.']));
  var pick=el('span',{'class':'note-views',role:'group','aria-label':'AI와 같은 생각인지 다른 생각인지'});
  Object.keys(NT.VIEWS).forEach(function(k){var b=el('button',{type:'button','class':'btn note-view','data-ai-view':k,'aria-pressed':String(NT.get(s,h.phase).aiView===k)},NT.VIEWS[k]);
   b.addEventListener('click',function(){NT.set(s,h.phase,'aiView',NT.get(s,h.phase).aiView===k?'':k);var now=NT.get(s,h.phase).aiView;pick.querySelectorAll('[data-ai-view]').forEach(function(n){n.setAttribute('aria-pressed',String(n.dataset.aiView===now));});noteSaved(box,PB.App.save());});pick.appendChild(b);});
  box.appendChild(line(['나는 ',pick,'이다.']));
  box.appendChild(line([el('span',{'class':'note-nowrap'},'왜냐하면'),' ',blank(s,h,box,'aiWhy','note-ai-why','그렇게 생각한 까닭',null,120)]));/* ‘왜냐하 / 면’으로 끊기지 않게 */
  box.appendChild(el('p',{'class':'note note-saved',role:'status'}));return box;
 }
 /* 2026-11-09 교사 플레이테스트 4: 같은 조건으로 다시 한 게임의 같은 단계와 비교 한두 줄(js/run-compare.js — 이미 계산된 숫자만).
  * s.runId = 게임 구분(세션 선택 필드, 예전 저장본엔 없어 여기서 붙임 — App.save가 저장). 기록은 localStorage ethicity.publicness.stageRuns
  * 2026-11-18 검토 8·9번: 요약에 노선별 차량 종류(일반·직행·광역)와 그 단계 무임 정책·집에 머문 이동을 함께 남긴다(설정·정책을 넘김) */
 function compareLines(App,s,h){
  var RC=PB.RunCompare,store=null;if(!RC)return null;try{store=root.localStorage;}catch(e){return null;}if(!store)return null;
  if(!s.runId)s.runId=RC.newId();
  var key=RC.scenarioKey(s,(s.config&&s.config.SCENARIO_VERSION)||PB.config.SCENARIO_VERSION),cur=RC.summary(h,s.draft,{config:s.config,elder:PB.Session.elderChoice(s)}),prev=RC.previous(store,key,h.phase,s.runId);
  RC.remember(store,key,h.phase,s.runId,cur,Date.now());
  return prev?RC.lines(prev.sum,cur,{duration:App.duration,won:App.won,route:PB.Names.route,name:App.nodeName}):null;
 }
 PB.UI.result=function(App,panel){
  var result=original(App,panel),s=App.s,h=s.history[s.history.length-1],m=h.metrics,k=m.costs,res=s.current.result,last=s.phase>=s.config.phases.length||!!(s.end&&s.end.cause==='contract');
  if(PB.StageNotes)PB.StageNotes.logPlan(s,h.phase,s.draft,res);/* 보고서가 노선을 색 이름으로 부르게 출발 계획을 남김(결과 화면에서 초안 = 출발한 계획). res = 운행 중 옮긴 버스가 달리기 시작한 시각을 함께 남김 */
  var eyebrow=q(panel,'.eyebrow'),title=q(panel,'h2'),scores=q(panel,'#scores'),family=q(panel,'#family-result'),summary=q(panel,'#resident-summary'),notice=q(panel,'#finance-status');
  var details=q(panel,'#result-details'),next=q(panel,'#btn-next-phase'),cards=q(panel,'#resident-day-results');
  var callouts=[].slice.call(panel.querySelectorAll(':scope > p.callout')).filter(function(n){return n!==family&&n!==notice;});
  var news=[].slice.call(panel.querySelectorAll(':scope > details')).filter(function(d){return d.querySelector('#bubble-replay');})[0];
  // 1. 한 줄 요약 + 큰 숫자 2개
  var rs=h.residents||{},ids=Object.keys(rs).filter(function(id){return rs[id];}),happy=ids.filter(function(id){return rs[id].satisfied;}).length;
  var head=el('section',{id:'result-headline','class':'result-headline','aria-label':'이번 단계 요약'});
  /* P2(2026-11-05): 시작 화면의 예정 이동과 결과 건수가 같은 뜻으로 읽히게 ‘기본 139건 + 추가 3건’. 추가 = 도착 뒤 생긴 다음 이동 + 돌발 수요 */
  var q0=m.requests||{planned:m.N,followUps:0,extra:0},more=(q0.followUps||0)+(q0.extra||0);
  head.appendChild(el('p',{id:'result-lead','class':'result-lead'},'이동 요청 '+m.N+'건'+(more?'(기본 '+q0.planned+'건 + 추가 '+more+'건)':'')+' 중 '+m.arrived+'건이 도착했어요.'+(ids.length?' 주요 인물 '+ids.length+'명 중 '+happy+'명이 만족했어요.':'')));
  /* 2026-11-18 플레이테스트 P1-10: 보고서·점수가 세는 ‘평가 대상’ 건수와 다르면 한 줄(UI.evalCountLine) */
  var evalLine=PB.UI.evalCountLine&&h.scores&&h.scores.mobility?PB.UI.evalCountLine(m.N,h.scores.mobility):'';if(evalLine)head.appendChild(el('p',{id:'result-eval-count','class':'note'},evalLine));
  /* P1-10: 지난 결과에서 고른 목표를 이번 결과에서 다시 짚는다(계산에는 쓰지 않음) */
  var goalKey=(s.choices||{})[h.phase-1],prev=s.history.filter(function(x){return x.phase===h.phase-1;})[0];
  if(goalKey&&prev){var pm=prev.metrics,goalLine=goalKey==='longest'?'최장 대기 지난 단계 '+App.duration(pm.maxWait)+' → 이번 '+App.duration(m.maxWait):'도착률 지난 단계 '+PB.Metrics.fmtRate(pm.arrivalRate)+' → 이번 '+PB.Metrics.fmtRate(m.arrivalRate);head.appendChild(el('p',{id:'result-goal'},'이번 목표: '+S.CHOICES[goalKey]+' → 결과: '+goalLine));}
  var big=el('div',{'class':'result-big'});
  [['도착률',PB.Metrics.fmtRate(m.arrivalRate),m.N+'건 중 '+m.arrived+'건','result-stat-arrival'],['이번 단계 수지',(k.total>0?'+':'')+App.won(k.total),'누적 잔액 '+App.won(S.balance(s)),'result-stat-profit']].forEach(function(r){
   var c=el('div',{'class':'result-stat',id:r[3]});c.appendChild(el('span',{'class':'stat-label'},r[0]));var v=c.appendChild(el('strong',{'class':'stat-value'},r[1]));c.appendChild(el('span',{'class':'stat-sub'},r[2]));
   if(r[3]==='result-stat-profit'&&k.total<0)v.classList.add('negative');big.appendChild(c);});
  head.appendChild(big);
  var cmp=compareLines(App,s,h);if(cmp){var cbox=el('div',{id:'result-rerun','class':'result-rerun'});cbox.appendChild(el('p',{id:'result-rerun-numbers'},cmp.numbers));cbox.appendChild(el('p',{id:'result-rerun-plan','class':'note'},cmp.plan));head.appendChild(cbox);}

  /* 2026-11-06 P0-1: 다음 행동 제안의 첫 줄은 접힌 기록 밖에도(같은 문장) */
  var firstTip=scores&&scores.querySelector('#score-tips li');if(firstTip)head.appendChild(el('p',{id:'result-first-tip','class':'result-first-tip'},firstTip.textContent));
  /* P1-4: 운행 중 → 종료 정산 → 최종 3줄 + 지금 추세로 학기 말 잔액. 숫자는 정산표 그대로 나눠 보이기만 한다 */
  var sp=PB.UI.Econ.settleParts(k);
  if(sp){var settle=el('div',{id:'result-settle'}),sline=function(a,b,c){var n=el('p',c?{'class':c}:null);n.appendChild(el('span',null,a));n.appendChild(el('b',null,b));settle.appendChild(n);},sg=PB.UI.Econ.signed;
   sline('운행 중 (기본 지원 + 운임 − 운영·연료)',sg(sp.running));sline('종료 정산 (보유비 −'+App.won(sp.holding)+(sp.lease?', 임차료 −'+App.won(sp.lease):'')+', 공공서비스 수행분 +'+App.won(sp.service)+')',sg(sp.settle));sline('최종 이번 단계 수지',sg(sp.total),'settle-final');head.appendChild(settle);}
  var trend=PB.UI.Econ.trendLine(s,'이번 단계');if(trend)head.appendChild(el('p',{id:'result-trend','class':'trend-line'+(trend.warn?' warn':'')},trend.text));
  if(PB.UI.fairness&&PB.UI.fairness.profitLegend&&(function(sf){return Object.keys(sf).some(function(k){return sf[k].tier;});})(PB.Metrics.stopFares(res)))head.appendChild(PB.UI.fairness.profitLegend(App));
  // 2. 인물 카드
  var people=el('section',{id:'result-people','class':'result-people','aria-labelledby':'result-people-h'});people.appendChild(el('h3',{id:'result-people-h'},'주민들의 하루'));
  if(cards){people.appendChild(cards);people.appendChild(el('p',{'class':'note'},'카드를 누르면 작은 지도에서 그 구간을 보여 줘요.'));}
  // 3. 이번 운행에서 생긴 일
  var ev=events(App,s,h),evs=el('section',{id:'result-events','class':'result-events','aria-labelledby':'result-events-h'});evs.appendChild(el('h3',{id:'result-events-h'},'이번 운행에서 생긴 일'));
  var ul=el('ul',{'class':'plain'});ev.slice(0,3).forEach(function(e){ul.appendChild(el('li',null,e.text));});if(!ev.length)ul.appendChild(el('li',null,'특별한 사건 없이 운행했어요.'));evs.appendChild(ul);
  if(ev.length>3)evs.appendChild(el('p',{'class':'note'},'그 밖의 '+(ev.length-3)+'건은 자세한 기록에서 볼 수 있어요.'));
  // 5. 자세히: 점수·대기·지역·노선·기록·표·재정(내용은 그대로)
  /* 2026-11-06 P0-1: 펼친 내용이 아래 고정 바 밑에 생겨 안 열린 것처럼 보였다 — 이름을 풀어 쓰고(화살표는 CSS), 눌러서 열면 제목을 화면 위로. 텍스트 모드가 자동으로 펼칠 땐 움직이지 않는다 */
  var sm=details.querySelector('summary'),byHand=false;sm.textContent='자세한 기록 보기 (점수·지도·재정)';
  sm.addEventListener('click',function(){byHand=true;});
  details.addEventListener('toggle',function(){var go=byHand&&details.open;byHand=false;if(!go)return;var calm=root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches;sm.scrollIntoView({block:'start',behavior:calm?'auto':'smooth'});});
  var after=sm.nextSibling,put=function(n){if(n)details.insertBefore(n,after);};
  put(scores);
  var most=res.passengers.reduce(function(a,p){return !a||p.waitTotal>a.waitTotal?p:a;},null),rd=most&&s.config.residents.filter(function(r){return r.id===most.residentId;})[0];
  var key=el('section',{id:'result-key-metrics','class':'result-key-metrics'});key.appendChild(el('h3',null,'가장 오래 기다린 사람'));key.appendChild(el('p',null,most?App.duration(most.waitTotal)+' · '+(rd?rd.name:App.nodeName(most.o)+' 출발 승객'):'발생한 요청 없음'));
  key.appendChild(el('p',{'class':'note'},'목적지까지 못 간 사람이 운행이 끝날 때까지 기다린 시간도 포함해요. 잇는 노선이 없는 요청은 대기 시간과 별도로 상세 기록에서 확인해요.'));put(key);
  put(summary);if(PB.UI.fairness&&PB.UI.fairness.stopTable)put(PB.UI.fairness.stopTable(App,s,res));
  var decisions=(s.emergencyLog||[]).filter(function(a){return a.phase===s.phase;}),mids=(s.midChanges||[]).filter(function(c){return c.phase===s.phase;});
  if(decisions.length||mids.length){var report=el('section',{id:'emergency-report'});report.appendChild(el('h3',null,'운행 중 바꾼 것'));
   mids.forEach(function(c){var applied=c.kind==='move'&&res.log.filter(function(e){return e.type==='reassign'&&e.bus===c.busId&&e.t>=c.at;})[0];report.appendChild(el('p',{'class':'mid-change-line'},PB.UI.midLine(App,c)+(c.kind!=='move'?' · 그 뒤 이 노선 버스는 바뀐 정류장을 따랐어요(이번 운행만).':applied?' · '+App.clock(applied.data.starts)+'부터 달림':' · 운행이 끝날 때까지 옮겨 가지 못했어요.')));});decisions.forEach(function(a){var applied=res.log.filter(function(e){return e.type==='reassign'&&e.bus===a.busId&&e.t>=a.at;})[0];report.appendChild(el('p',null,App.clock(a.at)+' · '+(a.busId==null?'변경 없이 계속':'버스 한 대 → '+PB.Names.route(a.routeNum)+(applied?' · '+App.clock(applied.data.starts)+'부터 투입':' · 운행 종료까지 안전하게 옮길 기회가 없었어요.'))));});
   if(s.current.baseline)report.appendChild(el('p',{'class':'note'},'같은 날 고치지 않았다면 도착 '+s.current.baseline.arrived+'건 → 고친 뒤 '+m.arrived+'건. 출발 전 예상과는 돌발 수요 조건이 달라요.'));put(report);}
  callouts.forEach(put);
  ['#route-report','#run-log'].forEach(function(id){put(q(panel,id));});
  if(news){var sec=news.querySelector('section'),old=sec.querySelector('#bubble-replay');sec.replaceChild(bubbles(App,s),old);details.appendChild(news);}
  var finance=details.querySelector('#finance');if(finance)details.appendChild(finance);
  /* P2-6(2026-11-02): ‘자세히’ 안의 항목을 소제목별로 접는다(내용은 그대로). 기본으로 ‘두 점수’(가장 많이 남은 곳 포함)만 펼침 */
  [].slice.call(details.children).forEach(function(n){
   if(n===sm||n.tagName==='DETAILS'||n.tagName==='SUMMARY')return;
   var h=n.querySelector&&n.querySelector('h2,h3,h4'),sub=el('details',{'class':'detail-sub','data-for':n.id||''}),s2=el('summary',{'class':'detail-sub-h'});
   if(h&&(h.parentNode===n||h.parentNode.parentNode===n)){s2.appendChild(h);}else s2.textContent=n.getAttribute&&n.getAttribute('aria-label')||'더 보기';
   if(n.id==='scores')sub.open=true;details.insertBefore(sub,n);sub.appendChild(s2);sub.appendChild(n);
  });
  var mapButton=el('button',{type:'button','class':'btn',id:'result-map-toggle',onclick:function(){document.body.classList.toggle('result-map-open');mapButton.setAttribute('aria-expanded',String(document.body.classList.contains('result-map-open')));App.syncStage({});}},'결과 지도 보기');details.insertBefore(mapButton,sm.nextSibling);
  // 다음 단계 버튼은 아래 고정 바(자세히를 펼쳐도 밀려나지 않게)
  var bar=el('div',{id:'result-next-bar','class':'result-next-bar'});bar.appendChild(next);
  panel.textContent='';[eyebrow,title,head,notice,family,people,evs].concat(PB.UI.fairness&&PB.UI.fairness.resultBlocks?PB.UI.fairness.resultBlocks(App,s,h):[],[aiCard(App,s,h,last),think(App,s,h,last),details,bar]).forEach(function(n){if(n)panel.appendChild(n);});
  var cut=PB.UI.nextCut&&!last?PB.UI.nextCut(s):null;if(cut&&PB.Cutscene.preload)PB.Cutscene.preload(cut);
  return result;
 };
})(window);
