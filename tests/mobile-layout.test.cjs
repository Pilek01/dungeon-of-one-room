const {test} = require('node:test');
const assert = require('node:assert/strict');
const {combatLayout} = require('../render/mobile-experience.js');

test('usable dimensions select the larger feasible square, including the 700/701 boundary', () => {
  for (const [w,h,side] of [
    [320,568,264],[360,640,336],[375,667,359],[390,700,374],[390,701,374],
    [390,744,374],[390,844,374],[412,915,396],[568,320,232],[640,360,304],
    [667,375,331],[844,390,374],[915,412,396],[360,720,344],[740,320,304],
    [768,1024,576],[1024,768,576],[600,600,296],[844,288,272]
  ]) assert.equal(combatLayout(w,h).side,side,w+'x'+h);
  assert.equal(combatLayout(600,600).wide,false);
  assert.equal(combatLayout(844,288).short,true);
  assert.equal(combatLayout(844,390).short,false);
});

test('both thumb zones fit beside or below the board without shrinking a touch target', () => {
  for (let w=320;w<=1100;w+=11) for(let h=320;h<=1100;h+=7) {
    const {side,cell,wide,stacked}=combatLayout(w,h);
    assert.ok(cell>=48 && side>0 && side<=576);
    if(wide) {
      assert.ok(2*(3*cell+8)+16+side<=w);
      assert.ok(124+4*cell<=h);
    } else {
      assert.ok(3*cell+8<=(w-16)/2);
      assert.ok(side+3*cell+150+(stacked?52:0)<=h, w+'x'+h);
    }
  }
});
