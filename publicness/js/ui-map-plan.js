/* Map-first shell; the existing text editor and map gestures share Session mutations.
 * 버스 배치(2026-10-27): 지도 아래 ‘대기 버스’(쉬는 버스)를 노선으로 끌어 놓으면 1대 증차, 노선 위 고정 표시 ‘버스 ×N’에서 끌어
 * 대기로 놓으면 회수·다른 노선에 놓으면 이동. 드래그 시작만으로는 아무것도 바뀌지 않고, 유효한 곳에 놓을 때 한 번만 반영한다.
 * 클릭·탭·키보드는 ‘버스 고르기 → 노선(또는 대기로 돌리기) 고르기’ 두 단계로 같은 일을 한다. 계획 단계 버스에는 승객이 없다(운행은 출발 뒤 엔진 재생). */
(function(root){
  'use strict';
  var PB=root.PB,S=PB.Session,original=PB.UI.plan,state={session:null,phase:null,text:false,ai:false,bus:null,from:null,person:null};
  var SPRITE='assets/art/bus-sprite.webp',HIT=44,MARGIN=12,HINT_KEY='ethicity.publicness.busHint',drag=null,fairRO=null,fairMem={key:null,top:null,ch:0};
  function app(){return PB.App;}
  function button(id,text,fn){var b=app().el('button',{id:id,type:'button','class':'btn',onclick:fn},text);return text==='×'?PB.Icons.label(b,'close','닫기'):id==='btn-lease'?PB.Icons.label(b,'plus',text.replace(/^\+\s*/,'')):b;}
  function redraw(){app().keepFocus=true;app().render();}
  function mobileDecision(App,bar,actions,card){
    var needed=PB.Choices.required(App.s).length>0;
    var topic=card.querySelector('.fair-sub')?'청원과 요금':card.id==='petition-card'?'청원':'무임승차';
    var open=button('decision-open',topic+(needed?' 답하기':' 다시 보기'),function(){
      var sheet=App.el('dialog',{id:'fair-sheet','aria-labelledby':'fair-heading'});
      var head=App.el('header'), done=button('decision-done',needed?'닫기':'선택 완료',function(){sheet.close();});
      done.classList.add('fair-done');
      head.append(App.el('strong',{id:'fair-heading'},App.s.phase+'단계 · '+topic),done);
      [card].concat(Array.from(card.querySelectorAll('.fair-sub'))).forEach(function(section){
        var question=App.el('div',{'class':'fair-question'}), answer=App.el('div',{'class':'fair-answer'});
        var column=question;
        Array.from(section.children).forEach(function(n){
          if(n.classList.contains('fair-sub'))return;
          if(n.classList.contains('fair-options'))column=answer;
          column.appendChild(n);
        });
        section.prepend(question,answer);
      });
      card.querySelectorAll('.fair-why-label').forEach(function(n){n.textContent='이유 (선택)';});
      card.querySelectorAll('input').forEach(function(n){
        n.placeholder='생각을 적어 보세요';
        n.setAttribute('enterkeyhint','done');
        n.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing)n.blur();});
      });
      sheet.append(head,card);
      bar.appendChild(sheet);
      sheet.addEventListener('close',function(){
        if(!sheet.isConnected)return;
        sheet.remove();
        redraw();
        var back=document.getElementById('decision-open');
        if(back)back.focus({preventScroll:true});
      },{once:true});
      sheet.showModal();
    });
    open.setAttribute('aria-haspopup','dialog');
    open.dataset.needed=String(needed);
    if(needed){open.classList.add('btn-primary');actions.appendChild(open);}
    else bar.insertBefore(open,card);
  }
  function say(text){var m=document.querySelector('#map-plan-message');if(m)m.textContent=PB.Names?PB.Names.text(text):text;}
  /* 노선·버스는 번호 대신 색 이름(js/route-names.js, 2026-11-02) — R(2) = ‘초록 노선’, B(id) = ‘초록 버스’·‘대기 버스’ */
  function R(num){return PB.Names.route(num);}function B(id,num){return PB.Names.bus(id,null,num);}
  function sprite(cls){var i=app().el('img',{src:SPRITE,alt:'','class':cls||'bus-sprite',draggable:'false'});return i;}
  function busesOn(num){return app().s.draft.buses.filter(function(b){return b.routeNum===num;});}
  function resting(){return app().s.draft.buses.filter(function(b){return b.routeNum==null;});}
  function drawn(){var g=S.graph(app().s);return S.routesInOrder(app().s).filter(function(r){return r.nodes.length>=2&&r.nodes.every(function(n){return g.has(n);});});}
  function hintSeen(){try{return root.localStorage.getItem(HINT_KEY)==='1';}catch(e){return false;}}
  function markHint(){try{root.localStorage.setItem(HINT_KEY,'1');}catch(e){/* 이번 창에서만 */}var h=document.querySelector('#depot-hint');if(h)h.remove();}
  function why(id,num){return id===7?'직행 버스는 직행 노선 전용이에요.':id===9?'광역 버스는 광역 노선 전용이에요.':num===6?'광역 노선에는 광역 버스만 배정할 수 있어요.':num===5?'직행 노선에는 직행 버스만 배정할 수 있어요.':'이 버스는 해당 노선에 배정할 수 없어요.';}
  // 배치 전후 대수·배차 간격·비용 변화(운영+연료, 기본 수요 기준 시각표). 같은 버스를 옮기면 원래 노선 비용이 빠진다
  function gap(num,n){var h=PB.UI.Econ.headway(app().s,num,n);return h==null?'':app().duration(h);}
  function change(num,d){var n=busesOn(num).length,m=n+d;return R(num)+' '+n+'→'+m+'대'+(m?' · 간격 '+(n?gap(num,n)+' → ':'')+gap(num,m):' · 운행 대기');}
  function costDelta(id,to,from){var s=app().s,add=to!=null?S.busCost(s,id,to)||0:0,sub=from!=null?S.busCost(s,id,from)||0:0,d=add-sub;
    return ' · 운영·연료 '+(d>=0?'+':'−')+'약 '+app().won(Math.abs(d)).replace('−','');}

  // 버스 한 대를 노선(num) 또는 대기(null)로. 같은 자리면 아무것도 바꾸지 않는다. 바꾸면 되돌리기 한 번으로 돌아간다
  function commit(id,num){
    var cur=app().s.draft.buses.filter(function(x){return x.id===id;})[0];
    if(!cur||cur.routeNum===num){state.bus=null;state.from=null;redraw();return false;}
    if(!S.canAssign(app().s,id,num)){say(why(id,num));return false;}
    if(num!=null&&!drawn().some(function(r){return r.num===num;})){say(R(num)+'은 아직 정류장이 두 곳 미만이에요. 노선을 먼저 이어 주세요.');return false;}
    var from=cur.routeNum,who=from!=null?R(from)+'의 버스 한 대':B(id,null).replace(/^대기 버스/,'대기 버스 한 대');PB.UI.planAssignBus(id,num);state.bus=null;state.from=null;markHint();
    redraw();
    say(num==null?who+'를 대기로 돌렸어요.'+(from!=null&&!busesOn(from).length?' '+R(from)+'은 운행 대기예요 — 버스를 옮겨 주세요.':' '+R(from)+' '+busesOn(from).length+'대 운행.')
      :who+'가 '+R(num)+'을 달려요 · '+R(num)+' '+busesOn(num).length+'대 운행'+(from!=null?' · '+R(from)+' '+(busesOn(from).length?busesOn(from).length+'대 남음':'운행 대기'):'')+'.');
    return true;
  }
  function assign(num){if(state.bus==null)return false;commit(state.bus,num);return true;}

  // 화면 좌표(client) → 노선별 최소 거리. 차선 간격(laneOffset, SVG 단위 110=지도 1칸)까지 반영해 실제 그려진 선과 맞춘다
  // 그려진 노선 구간을 무대 기준 화면 좌표로(한 번 계산해 여러 점의 거리에 쓴다)
  function segments(){
    var v=app().view,out=[];
    drawn().forEach(function(r){for(var i=1;i<r.nodes.length;i++){
      var a=app().nodeXY(r.nodes[i-1]),b=app().nodeXY(r.nodes[i]),o=v.laneOffset?v.laneOffset(r.nodes[i-1],r.nodes[i],r.num):{dx:0,dy:0};
      out.push({num:r.num,p:v.project(a.x+o.dx/110,a.y+o.dy/110),q:v.project(b.x+o.dx/110,b.y+o.dy/110)});
    }});return out;
  }
  // 무대 기준 점(px,py) → 노선별 최소 거리, 가까운 순
  function nearest(segs,px,py){
    var best={};segs.forEach(function(s){var dx=s.q.left-s.p.left,dy=s.q.top-s.p.top,l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((px-s.p.left)*dx+(py-s.p.top)*dy)/l)):0,d=Math.hypot(px-s.p.left-t*dx,py-s.p.top-t*dy);
      if(!(s.num in best)||d<best[s.num])best[s.num]=d;});
    return Object.keys(best).map(function(n){return {num:Number(n),d:best[n]};}).sort(function(a,b){return a.d-b.d;});
  }
  function distances(x,y){var box=document.querySelector('#stage').getBoundingClientRect();return nearest(segments(),x-box.left,y-box.top);}
  // 놓을 곳 판정: 대기 영역 > ‘버스 ×N’ 표시·노선 버튼 > 지도 위 선(주변 HIT px). 두 노선이 MARGIN px 안으로 비슷하게 가까우면 ‘모호’ — 임의로 고르지 않는다
  function targetAt(x,y){
    var hit=document.elementFromPoint(x,y);
    if(hit&&hit.closest('#bus-depot'))return {kind:'depot'};
    var badge=hit&&hit.closest('.route-bus,#plan-toolbar .route-tab');
    if(badge&&badge.dataset.num)return {kind:'route',num:Number(badge.dataset.num)};
    var stage=document.querySelector('#stage').getBoundingClientRect();
    if(x<stage.left||x>stage.right||y<stage.top||y>stage.bottom)return {kind:'none'};
    var d=distances(x,y);
    if(!d.length||d[0].d>HIT)return {kind:'none'};
    if(d[1]&&d[1].d<=HIT&&d[1].d-d[0].d<MARGIN)return {kind:'ambiguous',nums:[d[0].num,d[1].num]};
    return {kind:'route',num:d[0].num};
  }
  // 드래그 중 안내 문구와 놓을 수 있는지
  function verdict(id,from,t){
    if(t.kind==='depot')return from==null?{ok:false,text:'대기 중인 버스예요. 노선으로 끌어 놓으세요.'}:{ok:true,text:'놓으면 대기로 · '+change(from,-1)+costDelta(id,null,from)};
    if(t.kind==='ambiguous')return {ok:false,text:R(t.nums[0])+'과 '+R(t.nums[1])+'이 겹치는 곳이에요. 조금 더 움직여 한 노선을 고르세요.'};
    if(t.kind!=='route')return {ok:false,text:from==null?'노선 가까이에 놓으세요.':'노선 위나 아래 대기 영역에 놓으세요.'};
    if(t.num===from)return {ok:false,text:'지금 달리는 노선이에요.'};
    if(!S.canAssign(app().s,id,t.num))return {ok:false,text:why(id,t.num)};
    if(!drawn().some(function(r){return r.num===t.num;}))return {ok:false,text:R(t.num)+'은 아직 정류장이 두 곳 미만이에요. 노선을 먼저 이어 주세요.'};
    return {ok:true,text:'놓으면 '+change(t.num,1)+(from!=null?' · '+change(from,-1):'')+costDelta(id,t.num,from)+' (기본 수요 기준)'};
  }
  function highlight(num){
    var svg=document.querySelector('#drop-highlight');if(!svg)return;svg.textContent='';
    document.querySelectorAll('.route-bus.drop-target,#plan-toolbar .route-tab.drop-target').forEach(function(n){n.classList.remove('drop-target');});
    delete svg.dataset.num;if(num==null)return;
    var r=S.routeByNum(app().s,num),v=app().view,color=app().routeStyle(num).color,pts=[];if(!r)return;
    for(var i=1;i<r.nodes.length;i++){var a=app().nodeXY(r.nodes[i-1]),b=app().nodeXY(r.nodes[i]),o=v.laneOffset?v.laneOffset(r.nodes[i-1],r.nodes[i],num):{dx:0,dy:0},p=v.project(a.x+o.dx/110,a.y+o.dy/110),q=v.project(b.x+o.dx/110,b.y+o.dy/110);pts.push(p.left+','+p.top+' '+q.left+','+q.top);}
    ['halo','line'].forEach(function(k){var pl=document.createElementNS('http://www.w3.org/2000/svg','polyline');pl.setAttribute('points',pts.join(' '));pl.setAttribute('class','drop-'+k);pl.style.stroke=k==='line'?color:'';svg.appendChild(pl);});
    svg.dataset.num=num;
    document.querySelectorAll('.route-bus[data-num="'+num+'"],#plan-toolbar .route-tab[data-num="'+num+'"]').forEach(function(n){n.classList.add('drop-target');});
  }

  // 드래그: 움직임 7px 전에는 클릭(고르기)으로 본다. 놓을 때만 바꾸고, 취소(Esc·pointercancel·캡처 잃음·잘못된 곳)는 아무것도 안 바꾼다
  function draggable(node,pick){
    node.addEventListener('pointerdown',function(e){
      if(e.button!==0||drag)return;var b=pick();if(!b)return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,bus:b.id,from:b.from,node:node,moved:false,touch:e.pointerType!=='mouse'};
      try{node.setPointerCapture(e.pointerId);}catch(err){/* 합성 이벤트 */}
    });
    node.addEventListener('pointermove',function(e){
      if(!drag||drag.id!==e.pointerId||drag.node!==node)return;
      if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)return;
      if(!drag.moved){drag.moved=true;document.body.classList.add('bus-dragging');node.classList.add('drag-source');
        var g=app().el('div',{id:'drag-ghost','aria-hidden':'true'});g.appendChild(sprite('ghost-sprite'));g.appendChild(app().el('span',{'class':'ghost-label'}));document.body.appendChild(g);drag.ghost=g;}
      e.preventDefault();move(e.clientX,e.clientY);
    });
    node.addEventListener('pointerup',function(e){
      if(!drag||drag.id!==e.pointerId||drag.node!==node)return;var d=drag;
      if(!d.moved){end();return;}// 클릭 처리는 click 이벤트가 한다
      state.ignoreClickUntil=performance.now()+350;var t=targetAt(e.clientX,e.clientY),v=verdict(d.bus,d.from,t);end();
      if(v.ok)commit(d.bus,t.kind==='depot'?null:t.num);else say((t.kind==='none'?'제자리로 돌아왔어요. ':'')+v.text);
    });
    node.addEventListener('pointercancel',function(e){if(drag&&drag.id===e.pointerId){end();say('끌기를 취소했어요. 바뀐 것은 없어요.');}});
    node.addEventListener('lostpointercapture',function(e){if(drag&&drag.id===e.pointerId&&drag.node===node&&drag.moved)root.setTimeout(function(){if(drag&&drag.id===e.pointerId){end();say('끌기를 취소했어요. 바뀐 것은 없어요.');}},0);});
  }
  function move(x,y){
    var t=targetAt(x,y),v=verdict(drag.bus,drag.from,t),g=drag.ghost;drag.target=t;
    // 손가락에 가리지 않도록 터치는 버스 그림을 위로 띄운다(판정 기준점은 손가락 위치 그대로)
    g.style.left=x+'px';g.style.top=(y-(drag.touch?44:0))+'px';g.classList.toggle('ok',v.ok);g.querySelector('.ghost-label').textContent=v.text;
    if(v.ok&&t.kind==='route'){g.style.setProperty('--ring',app().routeStyle(t.num).color);highlight(t.num);}else{g.style.removeProperty('--ring');highlight(null);}
    var depot=document.querySelector('#bus-depot');if(depot)depot.classList.toggle('drop-target',v.ok&&t.kind==='depot');
  }
  function end(){
    if(!drag)return;var d=drag;drag=null;
    if(d.ghost)d.ghost.remove();d.node.classList.remove('drag-source');document.body.classList.remove('bus-dragging');highlight(null);
    var depot=document.querySelector('#bus-depot');if(depot)depot.classList.remove('drop-target');
    try{if(d.node.hasPointerCapture&&d.node.hasPointerCapture(d.id))d.node.releasePointerCapture(d.id);}catch(e){/* 이미 풀림 */}
  }

  // 노선마다 고정 위치에 ‘버스 ×N’ — 선 위 구간 중앙들 중 정류장·다른 표시·인물에서 가장 먼 곳(움직이는 버스를 쫓지 않아도 됨)
  function positionBadges(){
    var layer=document.querySelector('#route-buses');if(!layer||!app().view||document.body.dataset.screen!=='plan')return;/* 운행 화면에선 손잡이가 숨어 있음(크기 0) */
    /* Place chips beside route segments, away from the endpoint handles. */
    var v=app().view,placed=[],avoid=[];
    S.graph(app().s).nodes.forEach(function(id){var n=app().nodeXY(id);avoid.push(v.project(n.x,n.y));});
    document.querySelectorAll('#stage:not(.compact-network) #map-people .map-person').forEach(function(f){avoid.push({left:parseFloat(f.style.left)+19,top:parseFloat(f.style.top)+19});});
    var segs=segments();
    // 표시는 선 ‘옆’에 둔다(2026-10-27) — 선 위를 덮으면 그 구간을 두 번 눌러 없애거나 경유지를 당길 자리가 사라진다(짧은 구간은 정류장 반경과 겹쳐 아예 못 누름).
    // 선에서 표시 크기만큼 수직으로 비켜 놓고, 정류장·인물·다른 표시·(자기 노선의 다른 구간 포함) 다른 선에서 가장 먼 쪽을 고른다
    /* 겹침은 거리 점수보다 먼저 본다(2026-11-01 휴대폰 지도 — 간판형 이름표 위에 손잡이가 앉던 문제). 예전엔 ‘가장 가까운 것까지 거리’ 하나로만 골라서,
     * 좁은 지도에선 모든 후보가 이웃 차선·정류장 때문에 점수가 0 근처라 이름표를 덮는 자리가 뽑혔다. 이제
     *  1순위: 이름표·정류장·번호 원·얼굴·시계 묶음·다른 손잡이(사각형) 어느 것과도 안 겹치고 노선 선도 안 덮는 자리
     *  2순위: 사각형은 안 겹치고 선만 덮는 자리 3순위: 가장 덜 나쁜 자리(시계 묶음·번호 원·정류장 여백을 덮는 편이 이름표·얼굴·다른 손잡이를 덮는 것보다 훨씬 낫다 — WT). 같은 순위 안에서는 예전 점수(가장 먼 곳)
     * 후보는 예전과 같은 구간 5곳 × 양옆이 먼저고, 거기 1순위가 없을 때만 구간 9곳 × 선에서 +10~+60px 더 떨어진 자리와 선 바로 위(null — 선을 덮지만 이름표·정류장을 덮는 것보다 낫다)까지 넓힌다(넓은 지도의 자리는 그대로).
     * 이름표는 정류장 바로 옆에 그대로 두고 손잡이가 비켜 간다 */
    var net=app().net?app().net.rects():[],boxes=[],SM=((app().s.config.ui||{}).map||{stop:9}).stop+4,WT={label:1000,face:1000,stop:4,cap:20,hud:2};
    function ov(a,q){return Math.max(0,Math.min(a.x+a.w,q.x+q.w)-Math.max(a.x,q.x))*Math.max(0,Math.min(a.y+a.h,q.y+q.h)-Math.max(a.y,q.y));}
    function crosses(rc){return segs.some(function(sg){var x0=rc.x,y0=rc.y,x1=rc.x+rc.w,y1=rc.y+rc.h,dx=sg.q.left-sg.p.left,dy=sg.q.top-sg.p.top,t0=0,t1=1,P4=[-dx,dx,-dy,dy],Q4=[sg.p.left-x0,x1-sg.p.left,sg.p.top-y0,y1-sg.p.top];
      for(var k=0;k<4;k++){if(P4[k]===0){if(Q4[k]<0)return false;}else{var t=Q4[k]/P4[k];if(P4[k]<0){if(t>t1)return false;if(t>t0)t0=t;}else{if(t<t0)return false;if(t<t1)t1=t;}}}return true;});}
    drawn().forEach(function(r){var el=layer.querySelector('[data-num="'+r.num+'"]');if(!el)return;var best=null,hw=el.offsetWidth/2||50,hh=el.offsetHeight/2||18;
      function better(a,b){return !b||a.tier<b.tier||(a.tier===b.tier&&(a.tier===2?a.area<b.area-0.5||(Math.abs(a.area-b.area)<=0.5&&a.m>b.m+0.5):a.m>b.m+0.5));}
      function search(fracs,extras){for(var i=1;i<r.nodes.length;i++)fracs.forEach(function(f){
        var a=app().nodeXY(r.nodes[i-1]),b=app().nodeXY(r.nodes[i]),o=v.laneOffset?v.laneOffset(r.nodes[i-1],r.nodes[i],r.num):{dx:0,dy:0};
        var p=v.project(a.x+(b.x-a.x)*f+o.dx/110,a.y+(b.y-a.y)*f+o.dy/110),P=v.project(a.x+o.dx/110,a.y+o.dy/110),Q=v.project(b.x+o.dx/110,b.y+o.dy/110);
        var dx=Q.left-P.left,dy=Q.top-P.top,len=Math.hypot(dx,dy)||1,nx=-dy/len,ny=dx/len,gap0=hw*Math.abs(nx)+hh*Math.abs(ny)+8;
        extras.forEach(function(ex0){var gap=ex0==null?0:gap0+ex0;[1,-1].forEach(function(side){
          var c={left:Math.max(hw+8,Math.min(layer.clientWidth-hw-8,p.left+nx*gap*side)),top:Math.max(hh+8,Math.min(layer.clientHeight-hh-8,p.top+ny*gap*side))},m=Infinity,bc={left:c.left+hw-14,top:c.top};/* 2026-11-24 P2-5: c = 색 점(노선 선 위), bc = 칩 상자 가운데(css #route-buses .route-bus — 점이 왼쪽 끝) */
          avoid.forEach(function(q){m=Math.min(m,Math.hypot(Math.max(0,Math.abs(q.left-bc.left)-hw),Math.max(0,Math.abs(q.top-bc.top)-hh)));});placed.forEach(function(q){m=Math.min(m,Math.hypot(q.left-bc.left,q.top-bc.top)*0.8);});
          net.forEach(function(q){var dx=Math.max(0,q.x-bc.left-hw,bc.left-hw-q.x-q.w),dy=Math.max(0,q.y-bc.top-hh,bc.top-hh-q.y-q.h);m=Math.min(m,Math.hypot(dx,dy));});
          segs.forEach(function(sg){if(sg.p.left===P.left&&sg.p.top===P.top&&sg.q.left===Q.left&&sg.q.top===Q.top)return;
            var ex=sg.q.left-sg.p.left,ey=sg.q.top-sg.p.top,l=ex*ex+ey*ey,tt=l?Math.max(0,Math.min(1,((bc.left-sg.p.left)*ex+(bc.top-sg.p.top)*ey)/l)):0;
            m=Math.min(m,Math.hypot(bc.left-sg.p.left-tt*ex,bc.top-sg.p.top-tt*ey)*1.5);});
          var rc={x:bc.left-hw-2,y:bc.top-hh-2,w:hw*2+4,h:hh*2+4},area=0;
          net.forEach(function(q){area+=ov(rc,q)*(WT[q.kind]||1);if(q.kind==='stop'){var cx=q.x+q.w/2,cy=q.y+q.h/2;area+=ov(rc,{x:cx-SM,y:cy-SM,w:SM*2,h:SM*2})*60;}});/* 정류장 마커 원 자체는 여백보다 무겁게 */boxes.forEach(function(q){area+=ov(rc,q)*1000;});
          var cand={c:c,m:m,area:area,rc:rc,tier:area>0?2:crosses({x:bc.left-hw,y:bc.top-hh,w:hw*2,h:hh*2})?1:0};
          if(better(cand,best))best=cand;
        });});
      });}
      /* 2026-11-24 플레이테스트 P2-5: 칩을 자기 노선 선 ‘위’에 붙인다(옆으로 비켜 두면 어느 노선 칩인지 헷갈렸다 — 2026-10-27 ‘선 옆’ 결정을 사용자 지시가 뒤집음).
       * 후보 = 구간 9곳의 선 위 점(null = 선에서 비키지 않음). 그중 이름표·정류장·얼굴·다른 칩과 가장 덜 겹치는 곳 — 짧은 구간 끊기·경유지 당기기는 칩 밖의 선으로 */
      search([0.5,0.4,0.6,0.3,0.7,0.2,0.8,0.1,0.9],[null]);
      if(best){placed.push(best.c);boxes.push(best.rc);el.style.left=best.c.left+'px';el.style.top=best.c.top+'px';}
    });
  }
  function positionPeople(){
    var scr=document.body.dataset.screen;if(!app()||!app().s||(scr!=='plan'&&scr!=='run'))return;
    var layer=document.querySelector('#map-people');if(!layer)return;
    // 인물 얼굴 자리는 지도 네트워크층이 이름표보다 먼저 정한다(net.facePos) — 이름표·번호 원·노선 선과 겹치지 않게. 층이 없을 때만 아래 방식
    /* 2026-11-02 재검증 P1-5 ④: 얼굴을 먼저 옮기고 노선 손잡이를 놓는다 — 손잡이는 얼굴 자리를 피하는데, 예전엔 옛 얼굴 자리로 한 번 놓였다가
     * 150ms 뒤 다시 옮겨 가서 그 사이 자리를 잡은 단계 배너 밑으로 들어갔다(2D 1148·3D 1440 2단계 route-bus-1) */
    if(app().net){PB.Demand.residents(app().s.config,app().s.phase).forEach(function(rd){var el=document.querySelector('#resident-map-'+rd.id),q=app().net.facePos(rd.id);if(el&&q){el.style.left=q.x+'px';el.style.top=q.y+'px';}});positionBadges();}
    else{
    positionBadges();
    var taken=(app().net?app().net.rects():[]).concat([].map.call(document.querySelectorAll('#route-buses .route-bus:not([hidden])'),function(b){var r=b.getBoundingClientRect(),s=document.querySelector('#stage').getBoundingClientRect();return {x:r.left-s.left,y:r.top-s.top,w:r.width,h:r.height};})),F=40;
    PB.Demand.residents(app().s.config,app().s.phase).forEach(function(rd){var el=document.querySelector('#resident-map-'+rd.id);if(!el)return;var n=app().nodeXY(rd.o),p=app().view.project(n.x,n.y),best=null;
      [[-F/2,-F-14],[-F-10,-F-6],[10,-F-6],[-F-16,-F/2],[16,-F/2],[-F/2,18]].some(function(o){var r={x:p.left+o[0],y:p.top+o[1],w:F,h:F};if(taken.some(function(q){return r.x<q.x+q.w&&q.x<r.x+r.w&&r.y<q.y+q.h&&q.y<r.y+r.h;}))return false;best=r;return true;});
      if(!best)best={x:p.left-F/2,y:p.top-F-14,w:F,h:F};taken.push(best);el.style.left=best.x+'px';el.style.top=best.y+'px';});}
    if(drag&&drag.target&&drag.target.kind==='route'&&document.querySelector('#drop-highlight').dataset.num)highlight(drag.target.num);
    var svg=document.querySelector('#resident-destination');if(!svg)return;svg.textContent='';if(!state.person)return;
    var rd=PB.Demand.residents(app().s.config,app().s.phase).filter(function(r){return r.id===state.person;})[0];if(!rd)return;
    var a=app().nodeXY(rd.o),b=app().nodeXY(rd.d),p=app().view.project(a.x,a.y),q=app().view.project(b.x,b.y),line=document.createElementNS('http://www.w3.org/2000/svg','line');
    [['x1',p.left],['y1',p.top],['x2',q.left],['y2',q.top]].forEach(function(k){line.setAttribute(k[0],k[1]);});svg.appendChild(line);
  }

  function depot(App){
    var list=resting(),box=App.el('section',{id:'bus-depot','aria-labelledby':'depot-h'}),head=App.el('div',{'class':'depot-head'});
    head.appendChild(App.el('h3',{id:'depot-h'},'대기 버스'));head.appendChild(App.el('span',{id:'depot-count'},list.length+'대'));
    /* 2026-11-18 플레이테스트 P2: 쉬는 버스가 빌린 버스뿐이면 ‘쉬어도 임차료 25,000원’(예전엔 빌린 버스도 ‘보유비 20,000원’), 섞여 있으면 둘 다 */
    var Fn=App.s.config.finance,nLease=list.filter(function(b){return b.leased;}).length,idleCost=list.length&&nLease===list.length?'쉬어도 임차료 '+App.won(Fn.lease.fee):'쉬어도 보유비 '+App.won(Fn.holding)+(nLease?' · 빌린 버스는 임차료 '+App.won(Fn.lease.fee):'');
    head.appendChild(App.el('span',{'class':'depot-cost'},'운행하면 1대 운영·연료 약 '+App.won(S.typicalBusCost(App.s))+' 더 · '+idleCost));box.appendChild(head);
    var row=App.el('div',{'class':'depot-buses',role:'group','aria-label':'대기 버스 — 고른 뒤 노선을 누르거나 노선으로 끌어 놓으세요'});
    var newBuses=App.phaseChanges(App.s).newBusIds;
    list.forEach(function(b,i){
      /* 버스 칩(2026-11-02): 그림 + 종류(‘버스’·‘빌린 버스’·‘직행 버스’·‘광역 버스’) — 번호(N호차) 대신. 여러 대면 화면 낭독에 ‘대기 버스 1/2’ */
      var tag=b.leased?'이번 단계만':App.s.config.challengeApplied&&b.id===7?'직행 전용':App.s.config.challengeApplied&&b.id===9?'광역 전용':'',kind=B(b.id,null).replace(/^대기 /,''),t=button('bus-token-'+b.id,'',function(){
        if(performance.now()<(state.ignoreClickUntil||0))return;var on=state.bus===b.id;state.bus=on?null:b.id;state.from=null;redraw();
        if(!on){var bt=document.querySelector('#bus-token-'+b.id);if(bt)bt.focus({preventScroll:true});say(B(b.id,null)+'를 보낼 노선을 누르세요 — 지도의 선, 선 끝 색 점, 노선 버튼 모두 돼요.');}});
      t.className='btn depot-bus';t.dataset.bus=b.id;t.dataset.kind=kind;t.appendChild(sprite());t.appendChild(App.el('span',{'class':'depot-id'},kind));if(tag)t.appendChild(App.el('small',null,tag));
      /* 이번 단계에 새로 온 버스: 그림·글자를 덮지 않는 ‘새’ 표(P1-3·P2 — 보유비는 툴팁·이름에) */
      var freshBus=newBuses.indexOf(b.id)>=0;if(freshBus){t.appendChild(App.el('span',{'class':'new-tag'},'새'));t.classList.add('has-new');}
      t.setAttribute('aria-pressed',String(state.bus===b.id&&state.from==null));t.setAttribute('aria-label',B(b.id,null)+(freshBus?' · 새 버스 · 보유비 단계당 '+App.won(App.s.config.finance.holding):'')+(list.length>1?' '+(i+1)+'/'+list.length:'')+(tag?' · '+tag:'')+' · 고른 뒤 노선을 누르세요');
      draggable(t,function(){return {id:b.id,from:null};});
      if(b.leased){var w=App.el('span',{'class':'leased-bus'});w.appendChild(t);w.appendChild(button('lease-return-'+b.id,'반납',function(){if(PB.UI.planUnlease(b.id))redraw();}));w.lastChild.classList.add('btn-sm');w.lastChild.setAttribute('aria-label','빌린 버스 반납(이번 단계 임차료 취소)');row.appendChild(w);}
      else row.appendChild(t);
    });
    if(!list.length)row.appendChild(App.el('p',{'class':'depot-empty'},'대기 버스 없음 — 노선 끝 색 점을 여기로 끌면 회수돼요.'));
    box.appendChild(row);
    if(state.bus!=null&&state.from!=null)box.appendChild(button('bus-rest',B(state.bus)+' 대기로 돌리기',function(){commit(state.bus,null);}));
    // 추가 임차: 이번 단계에만, 단계당 한도. 누르는 순간 대기 버스로 생기고(아직 돈이 나가지 않음), 출발하면 정산 때 한 번 낸다
    var L=App.s.config.finance.lease,left=S.leaseLimit(App.s),lb=button('btn-lease','+ 버스 빌리기 · '+App.won(L.fee),function(){if(PB.UI.planLease())redraw();});
    lb.classList.add('btn-sm');lb.disabled=!left;lb.setAttribute('aria-describedby','lease-note');box.appendChild(lb);
    box.appendChild(App.el('span',{id:'lease-note','class':'depot-cost'},left?'이번 단계만 · 남은 '+left+'대 · 쉬어도 임차료, 운행하면 운영·연료비 따로 · 단계가 끝나면 자동 반납':'이번 단계 임차 한도('+L.perPhase+'대)를 모두 썼어요'));
    if(list.length&&drawn().length&&!hintSeen())box.appendChild(App.el('p',{id:'depot-hint','class':'depot-hint'},'버스를 노선으로 끌어다 놓으세요'));
    // 노선 버스를 고른 상태에서 대기 영역을 누르면 회수(키보드는 ‘대기로 돌리기’ 버튼)
    box.addEventListener('click',function(e){if(state.bus!=null&&state.from!=null&&!e.target.closest('button'))commit(state.bus,null);});
    return box;
  }
  function badges(App,stage){
    var layer=App.el('div',{id:'route-buses','aria-label':'노선별 버스'});
    drawn().forEach(function(r){
      var on=busesOn(r.num),color=App.routeStyle(r.num).color,b=button('route-bus-'+r.num,'',function(){
        if(performance.now()<(state.ignoreClickUntil||0))return;
        if(state.bus!=null&&state.from!==r.num){assign(r.num);return;}
        if(state.from===r.num){state.bus=null;state.from=null;redraw();return;}
        if(!on.length){say(R(r.num)+'은 운행 대기예요 — 대기 버스나 다른 노선의 버스를 옮겨 주세요.');return;}
        var pick=on[on.length-1].id;state.bus=pick;state.from=r.num;redraw();var nb=document.querySelector('#route-bus-'+r.num);if(nb)nb.focus({preventScroll:true});
        say(R(r.num)+'의 버스 한 대를 골랐어요. 다른 노선을 누르면 옮기고, ‘대기로 돌리기’로 회수해요.');});
      /* 손잡이 표시(2026-11-05 사용자 승인 → 2026-11-24 1대도 ‘×1’): 1대 = 작은 색 점만(옛), 2대 이상 = ‘×2’(숫자만이면 노선 번호로 읽힌다 — 11-03 결정), 0대 = 점선 + ‘버스 없음’.
       * 고른 노선·끄는 중·놓을 자리인 노선만 ‘버스 N대’로 또렷하게(css). 대수는 늘 aria-label·data-buses에 */
      var chosen=PB.UI.planEditing&&PB.UI.planEditing()===r.num;
      b.className='route-bus'+(on.length?'':' idle')+(chosen?' is-active':'');b.dataset.num=r.num;b.dataset.buses=on.length;b.style.setProperty('--route',color);
      // 지도 네트워크층의 노선 시작 번호 원 자리에 겹쳐 놓는다(번호 원 + 옆에 운행 버스 수, 0이면 점선 테두리 = 운행 대기)
      var numEl=b.appendChild(App.el('span',{'class':'route-num'},PB.Names.showNumbers()?String(r.num):''));/* 번호 없는 색 점(설정 ‘노선 번호 표시’면 번호) */if(PB.MapNetwork&&PB.MapNetwork.luminance(color)>0.35)numEl.style.color='#1A1D24';/* 밝은 노선색(노랑·연보라)엔 어두운 숫자 */
      /* 2026-11-24 P2-5: 1대도 ‘×1’ — 예전엔 1대면 글자 없이 색 점만 남아 무엇인지 알 수 없었다 */
      b.appendChild(App.el('span',{'class':'route-count'},on.length?'×'+on.length:'버스 없음'));
      if(on.length)b.appendChild(App.el('span',{'class':'route-full'},'버스 '+on.length+'대'));
      b.setAttribute('aria-pressed',String(state.from===r.num));
      b.setAttribute('aria-label',R(r.num)+' '+(on.length?'버스 '+on.length+'대':'운행 대기 — 버스를 옮겨 주세요')+(state.bus!=null&&state.from!==r.num?' · 눌러서 '+B(state.bus)+' 보내기':on.length?' · 눌러서 한 대 고르기':''));
      b.title=b.getAttribute('aria-label');
      if(on.length)draggable(b,function(){var cur=busesOn(r.num);return cur.length?{id:cur[cur.length-1].id,from:r.num}:null;});
      layer.appendChild(b);
    });
    stage.appendChild(layer);
    var svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.id='drop-highlight';svg.setAttribute('aria-hidden','true');stage.appendChild(svg);
  }

  PB.UI.plan=function(App,panel){
    if(state.session!==App.s||state.phase!==App.s.phase)state={session:App.s,phase:App.s.phase,text:false,ai:false,bus:null,from:null,person:null};
    if(state.bus!=null){var sb=App.s.draft.buses.filter(function(b){return b.id===state.bus;})[0];if(!sb||sb.routeNum!==state.from){state.bus=null;state.from=null;}}// 되돌리기 등으로 고른 버스 자리가 바뀌었으면 고르기 해제
    var result=original(App,panel),stage=document.querySelector('#stage');
    ['plan-toolbar','map-people','resident-destination','plan-ai-popover','route-buses','drop-highlight'].forEach(function(id){var e=document.getElementById(id);if(e)e.remove();});
    var bar=App.el('div',{id:'plan-toolbar','aria-label':'노선 설계 도구'}),routes=panel.querySelector('.route-tabs');
    routes.querySelectorAll('.route-tab').forEach(function(t){t.dataset.num=t.id.replace('route-','');});
    routes.addEventListener('click',function(e){var chip=e.target.closest('.route-tab');if(chip&&state.bus!=null){e.preventDefault();e.stopImmediatePropagation();assign(Number(chip.dataset.num));}},true);
    var primary=App.el('div',{'class':'map-tools-row plan-primary'});primary.appendChild(routes);primary.appendChild(panel.querySelector('#btn-undo'));primary.appendChild(panel.querySelector('#btn-reset-routes'));bar.appendChild(primary);
    bar.appendChild(depot(App));
    if(PB.UI.Econ)bar.appendChild(PB.UI.Econ.planPanel(App.s,{editing:PB.UI.planEditing(),get econOpen(){return state.econOpen;},set econOpen(v){state.econOpen=v;}}));
    var actions=App.el('div',{'class':'map-tools-row plan-actions'}),text=button('plan-text-toggle',state.text?'텍스트 닫기':'텍스트로 편집',function(){state.text=!state.text;redraw();}),ai=button('plan-ai-toggle','AI 제안',function(){if(state.ai){closeAi();return;}state.ai=true;redraw();var h=document.querySelector('#plan-ai-h');if(h){h.tabIndex=-1;h.focus({preventScroll:true});}});
    text.setAttribute('aria-expanded',String(state.text));text.setAttribute('aria-controls','panel');ai.setAttribute('aria-expanded',String(state.ai));ai.setAttribute('aria-controls','plan-ai-popover');actions.appendChild(text);actions.appendChild(ai);actions.appendChild(panel.querySelector('#btn-depart'));bar.appendChild(actions);
    var message=panel.querySelector('#plan-message');bar.appendChild(App.el('p',{id:'map-plan-message',role:'status'},state.bus!=null?(state.from!=null?R(state.from)+'의 버스 한 대를 골랐어요. 다른 노선을 누르면 옮기고, ‘대기로 돌리기’로 회수해요.':B(state.bus)+'를 보낼 노선을 누르세요 — 지도의 선, 선 끝 색 점, 노선 버튼 모두 돼요.'):PB.Names.text(message.textContent)));
    /* 청원·무임 정책 카드와 ‘골라야 출발’ 줄은 글 편집 패널이 아니라 노선 도구 맨 위(노선 칩보다 위)에 둔다 — 안 열어도 보여야 출발할 수 있다 */
    /* 2026-11-11 플레이테스트 3: ‘골라야 출발’ 줄은 카드 안에 들어 있다(ui-fairness whyLine). 카드 없이 줄만 있는 예외일 때만 따로 옮긴다 — 넓은 화면에서는 css가 오른쪽 칸(slot)에 고정 */
    var loose=panel.querySelector('#choice-required');if(loose&&!loose.closest('.fair-card'))bar.insertBefore(loose,bar.firstChild);
    ['elder-card','petition-card'].forEach(function(id){var n=panel.querySelector('#'+id);if(n)bar.insertBefore(n,bar.firstChild);});
    /* 넓은 화면(rail)에서 카드가 칸보다 길 때의 스크롤 자리(2026-11-14 제출 전 수정).
     * 전에는 넘치기만 하면 늘 맨 아래로 붙였다(fcard.scrollTop = scrollHeight) → 낮은 화면(1366×650: 칸 162px · 카드 253px)에서는 질문 제목과 판단 근거가 계속 가려졌고,
     *   다시 그릴 때·창 크기를 바꿀 때마다 읽던 자리가 아래로 밀렸다. 이제:
     *   ① 처음에는 맨 위(질문·근거부터) — 제목은 css로 늘 위에 붙어 있다(.fair-card h3 sticky)
     *   ② 학생이 스크롤한 자리는 기억해 다시 그려도 그대로(fairMem — 카드·단계가 바뀌면 지움)
     *   ③ 단계 배너가 알림 줄에 떠 있는 동안만, 배너가 사라지며 칸이 늘어날 만큼만 내려 둔다 → 배너가 첫 클릭에 사라져도 카드의 버튼은 제자리(그 클릭이 빗나가지 않게 — 2026-11-11 플레이테스트 3의 까닭은 그대로 지킴)
     *   ④ 학생이 스크롤한 뒤에 칸 크기가 바뀌면 보이던 아래쪽을 기준으로 맞춘다(버튼이 손가락 밑에서 달아나지 않게) */
    var fcard=bar.querySelector('.fair-card'),fairProg=false;
    if(fcard)mobileDecision(App,bar,actions,fcard);
    var fairKey=fcard?(fcard.id||'card')+':'+App.s.phase:null;if(fairMem.key!==fairKey)fairMem={key:fairKey,top:null,ch:0};
    var fairSet=function(v){var max=Math.max(0,fcard.scrollHeight-fcard.clientHeight);v=Math.max(0,Math.min(max,Math.round(v)));if(Math.abs(fcard.scrollTop-v)>=1){fairProg=true;fcard.scrollTop=v;}fairMem.ch=fcard.clientHeight;fcard.classList.toggle('more-below',max-v>2);};
    var pinFair=function(){
      if(!fcard||!fcard.isConnected)return;
      if(!document.body.classList.contains('rail')||document.body.classList.contains('ai-open')){fcard.classList.remove('more-below');return;}
      var over=fcard.scrollHeight-fcard.clientHeight;
      if(over<=1){fairMem.top=null;fairSet(0);return;} /* 다 보이면 기억할 자리도 없다 */
      if(fairMem.top!=null){var keep=fairMem.top+(fairMem.ch||fcard.clientHeight)-fcard.clientHeight;fairSet(keep);fairMem.top=fcard.scrollTop;return;} /* ②④ */
      var banner=document.getElementById('map-banner'),strip=document.getElementById('map-strip'),extra=0;
      /* 배너가 사라지면 카드 칸이 얼마나 늘어날지는 알림 줄의 다른 알림에 따라 달라서(59~77px) 어림하지 않고 잰다: 배너를 잠깐 없는 셈 치고 카드 높이를 읽은 뒤 바로 되돌린다(같은 틀 안 — 화면에는 안 보임) */
      if(banner&&strip&&strip.contains(banner)){var was=banner.style.display,now=fcard.clientHeight;banner.style.display='none';extra=Math.max(0,fcard.clientHeight-now);banner.style.display=was;}
      fairSet(Math.min(over,extra)); /* ③ 배너가 없으면 0 = ① */
    };
    /* 학생이 직접 움직인 스크롤만 기억한다(휠·터치·키보드·초점 이동·스크롤 막대). 칸이 늘어나 브라우저가 스스로 끝에 맞춘 스크롤까지 기억하면 그 자리에 묶인다 */
    var fairIntent=0,fairMark=function(){fairIntent=Date.now();};
    var fairDown=0;
    if(fcard){['wheel','touchmove','keydown'].forEach(function(t){fcard.addEventListener(t,fairMark,{passive:true});});
      fcard.addEventListener('pointerdown',function(e){fairDown=Date.now();if(e.target===fcard)fairMark();},{passive:true}); /* 스크롤 막대만 — 버튼을 누른 것은 스크롤할 뜻이 아니다 */
      fcard.addEventListener('focusin',function(){if(Date.now()-fairDown>400)fairMark();}); /* Tab으로 옮긴 초점(브라우저가 그 자리로 스크롤) — 눌러서 생긴 초점은 뺀다 */
      fcard.addEventListener('scroll',function(){if(fairProg){fairProg=false;return;}if(Date.now()-fairIntent>1500)return;fairMark(); /* 관성 스크롤이 이어지는 동안 */
        fairMem.top=fcard.scrollTop;fairMem.ch=fcard.clientHeight;fcard.classList.toggle('more-below',fcard.scrollHeight-fcard.clientHeight-fcard.scrollTop>2);},{passive:true});}
    pinFair();root.requestAnimationFrame(pinFair);
    if(fairRO){fairRO.disconnect();fairRO=null;}if(fcard&&root.ResizeObserver){fairRO=new root.ResizeObserver(pinFair);fairRO.observe(fcard);}/* 알림이 떠서 칸이 잠깐 줄어들 때·창 크기가 바뀔 때도 */
    var issues=panel.querySelector('#plan-errors'),oldIssues=document.querySelector('#map-strip #plan-errors');if(oldIssues)oldIssues.remove();
    /* 휴대폰 배치(2026-11-02)는 오류 줄을 알림 줄(시간·수지 줄 위 겹침)에 — 정류장 하나만 이은 동안 잠깐 생겼다 사라지는 줄 때문에 지도 크기가 바뀌지 않게 */
    if(issues.textContent){var bc=document.body.classList,strip=document.getElementById('map-strip');if(strip&&(bc.contains('phone-p')||bc.contains('phone-l')||bc.contains('rail')||bc.contains('sheet')))strip.appendChild(issues);else bar.appendChild(issues);}
    var after=document.getElementById('map-strip')||stage;after.parentNode.insertBefore(bar,after.nextSibling); /* 좁은 화면 알림 줄(#map-strip) 다음 */
    document.body.classList.toggle('plan-text-open',state.text);document.body.classList.toggle('bus-picked',state.bus!=null);
    /* AI 제안 패널(2026-11-01 플레이테스트: 지도 오른쪽 절반을 덮어 제안 노선이 밑에 깔리고, 버튼은 스크롤해야 보이고, 닫기·제목이 없었다).
     * 넓은 화면 = 지도 밖 오른쪽 사이드바(그리드 한 칸 — 지도 틀이 그만큼 줄어 제안 노선 전체가 보임), 좁은 화면 = 아래 시트.
     * 제목 ‘AI 제안’ + 닫기(×, Esc도), 결정 버튼(내 노선 보기·거절·적용하고 고치기)은 아래 고정 줄이라 스크롤 없이 보인다. 적용하면 닫고 알림만 남긴다 */
    var pop=App.el('aside',{id:'plan-ai-popover','aria-labelledby':'plan-ai-h'}),tools=panel.querySelector('#ai-tools');pop.hidden=!state.ai;tools.open=true;
    var head=App.el('div',{'class':'ai-pop-head'});head.appendChild(App.el('h2',{id:'plan-ai-h'},'AI 제안'));
    var x=button('plan-ai-close','×',function(){closeAi();});x.setAttribute('aria-label','AI 제안 닫기');x.classList.add('btn-ghost','ai-close');head.appendChild(x);pop.appendChild(head);
    var body=App.el('div',{'class':'ai-pop-body'});body.appendChild(tools);pop.appendChild(body);
    var acts=tools.querySelector('#rec-card .row-actions');if(acts){acts.classList.add('ai-pop-actions');pop.appendChild(acts);}
    document.querySelector('#screen-game').appendChild(pop);document.body.classList.toggle('ai-open',!!state.ai);
    // 좁은 화면 시트는 지도 아래 빈 곳만큼만 올라온다(제안 노선이 시트에 덜 가리게). 자리가 260px보다 적으면 CSS 기본(화면 46%)
    if(state.ai&&root.innerWidth<960)root.requestAnimationFrame(function(){var sb=document.querySelector('#stage').getBoundingClientRect().bottom,room=Math.floor(root.innerHeight-sb-8);pop.style.maxHeight=room>=260?room+'px':'';});
    if(state.ai)root.requestAnimationFrame(placeAi);
    mapPeople(App,stage);var svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.id='resident-destination';svg.setAttribute('aria-hidden','true');stage.appendChild(svg);
    if(App.net)App.net.setFaces(PB.Demand.residents(App.s.config,App.s.phase).map(function(rd){return {id:rd.id,node:rd.o,size:40};}));
    badges(App,stage);
    var routeClick=App.onRouteClick;App.onRouteClick=function(num,index){if(!assign(num))routeClick(num,index);};
    requestAnimationFrame(positionPeople);return result;
  };
  // 지도 위 인물 얼굴(출발 정류장 옆). 계획 화면이 만들고, 운행 화면으로 바로 이어 볼 때(새로고침 등) 없으면 인물 HUD가 다시 만든다
  /* 2026-11-18 플레이테스트 P2: 다시 그릴 때마다 새 <img>를 만들어 AI 제안 적용 직후 얼굴이 1~3초 흰 원으로 깜빡였다 — 인물마다 한 장을 만들어 옮겨 쓴다(다시 불러오지 않음) */
  var faceImgs={};
  function faceImg(App,id){var src='assets/art/portrait-'+id+'-calm.webp',img=faceImgs[id];if(!img||img.getAttribute('src')!==src){img=App.el('img',{src:src,alt:''});faceImgs[id]=img;}return img;}
  function mapPeople(App,stage){
    var old=document.getElementById('map-people');if(old)old.remove();
    var people=App.el('div',{id:'map-people','aria-label':'주요 인물'});PB.Demand.residents(App.s.config,App.s.phase).forEach(function(rd){
      // 얼굴을 누르면 인물 HUD 칩과 같이 그 사람의 경로를 굵게(ui-hud.js) — 운행 중에도 그대로 쓴다
      var face=button('resident-map-'+rd.id,'',function(){if(PB.Hud)PB.Hud.toggle(rd.id);});face.className='map-person resident-face '+rd.id;
      face.setAttribute('aria-label',rd.name+' · '+App.nodeName(rd.o)+'에서 '+App.nodeName(rd.d)+'까지');face.setAttribute('aria-pressed',String(!!PB.Hud&&PB.Hud.selected()===rd.id));
      face.appendChild(faceImg(App,rd.id));face.title=face.getAttribute('aria-label');/* 지도엔 얼굴만 — 이름은 툴팁·aria-label(배지 체계 정리) */people.appendChild(face);
    });stage.appendChild(people);people.dataset.phase=App.s.phase;
  }
  /* P1-1(2026-11-02): 넓은 화면의 AI 제안 패널은 지도를 줄이지 않고 지도 오른쪽 가장자리에 겹쳐 띄운다(지도 틀 안, 위·오른쪽 8px) */
  function placeAi(){var pop=document.querySelector('#plan-ai-popover'),st=document.querySelector('#stage');if(!pop||pop.hidden||!st)return;
    if(root.innerWidth<960||document.body.classList.contains('rail')){pop.style.top=pop.style.right=pop.style.width=pop.style.maxHeight='';return;}/* 넓은 화면은 지도 옆 칸(css/mobile.css 지도 틀 고정) */
    var r=st.getBoundingClientRect(),w=Math.min(360,Math.max(280,Math.round(r.width*0.42)));pop.style.top=Math.max(8,Math.round(r.top)+8)+'px';pop.style.right=Math.max(8,Math.round(root.innerWidth-r.right)+8)+'px';pop.style.width=w+'px';pop.style.maxHeight=Math.max(300,Math.round(Math.min(r.bottom,root.innerHeight)-Math.max(8,r.top+8)-8))+'px';}
  root.addEventListener('resize',function(){root.requestAnimationFrame(placeAi);});
  PB.UI.mapLayout=positionPeople;
  PB.UI.mapPeople=function(App){mapPeople(App,document.querySelector('#stage'));requestAnimationFrame(positionPeople);};
  // AI 패널 닫기: 미리 보기 중이었으면 지도도 내 노선으로(제안은 남아 있어 다시 열면 그대로). 닫은 뒤 초점은 ‘AI 제안’ 버튼으로
  function closeAi(){state.ai=false;if(PB.UI.planSetPreview)PB.UI.planSetPreview(false);redraw();var t=document.querySelector('#plan-ai-toggle');if(t)t.focus({preventScroll:true});}
  // ‘적용하고 고치기’를 누르면 패널을 먼저 닫는다(적용 후 다시 그릴 때 닫힌 채로) — 알림은 ui-plan applyRec
  document.addEventListener('click',function(e){if(e.target.closest('#rec-accept')){state.ai=false;document.body.classList.remove('ai-open');}},true);
  document.addEventListener('keydown',function(e){
    if(e.key!=='Escape'||document.body.dataset.screen!=='plan'||document.querySelector('dialog[open]'))return;
    if(drag){end();say('끌기를 취소했어요. 바뀐 것은 없어요.');return;}
    var wasAi=state.ai;state.bus=null;state.from=null;state.person=null;state.ai=false;if(wasAi){closeAi();return;}redraw();
  });
  root.addEventListener('blur',function(){if(drag){end();say('끌기를 취소했어요. 바뀐 것은 없어요.');}});
  root.addEventListener('resize',function(){var scr=document.body.dataset.screen;if(scr==='plan'||scr==='run')positionPeople();});
  root.setInterval(positionPeople,150);
  PB.UI.busDrop={targetAt:targetAt,distances:distances};// 테스트용(놓을 곳 판정)
})(window);
