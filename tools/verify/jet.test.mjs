import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canFly, launch, moveJet} from '../../3d/js/jet.js';

const drive = () => ({mode:'drive', year:1, yearTarget:1, car:{x:0,z:0,steer:-1,v:0}});

test('only 2033 exploration can launch and the jet cannot stack', () => {
  const s = drive();
  for (const other of [{year:0},{year:.91},{yearTarget:0},{mode:'drone'},{mode:'cutscene'},
    {mode:'tour'},{sprint:{}},{race:{phase:'run'}}]) {
    assert.equal(canFly({...s,...other}),false);
  }
  assert.equal(launch({...s,paused:true}),false);
  assert.equal(launch(s),true);
  assert.equal(s.jet.spin,-1);
  s.jet.held=false;
  assert.equal(launch(s),false);
  assert.equal(s.jet.held,false);
});

function simulate(held,clearance,hz) {
  const s=drive();
  launch(s);
  const j=s.jet,c=s.car,dt=1/hz;
  j.held=held;
  let max=0;
  for (let i=0;i<7*hz;i++) {
    const status=moveJet(j,c,c.x+c.v*dt,c.z,dt,clearance);
    max=Math.max(max,j.y);
    if(status!=='air')return {max,x:c.x,safe:j.safeX,time:j.elapsed,status};
    assert.ok(j.y>=j.floor);
  }
  assert.fail('flight did not end');
}

test('tap, sustained thrust and safe landings are stable across rendering speeds', () => {
  for(const hz of [30,60,144]) {
    const tap = simulate(false,()=>0,hz), hold = simulate(true,()=>0,hz);
    assert.equal(tap.status,'land');
    assert.equal(hold.status,'land');
    assert.ok(Math.abs(tap.max-37.5)<.02);
    assert.ok(Math.abs(hold.max-112.5)<.02);
    assert.ok(Math.abs(tap.time-2.5)<=1/hz+1e-8);
    assert.ok(hold.time>4.6 && hold.time<4.8);
  }
});

test('a long burn clears a low roof, a tall wall stops the taxi, unsafe landings time out', () => {
  const block=x=>x>=50 && x<=110 ? 65 : 0;
  assert.ok(simulate(false,block,60).x<50);
  assert.ok(simulate(true,block,60).x>110);
  assert.ok(simulate(true,x=>x>=50?150:0,60).x<50);
  const river=simulate(false,x=>x>60?1.5:0,60);
  assert.equal(river.status,'recover');
  assert.ok(river.safe<=60);
  const roof=simulate(false,x=>x>=40&&x<=119?25:0,60);
  assert.equal(roof.status,'land');
  assert.ok(roof.x>119);
});
