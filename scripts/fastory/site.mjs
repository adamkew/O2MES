// Local address map. Programs belong to the released recipe. The physical
// paths, sensor names and FASTory OP / ink codes belong to this cell alone.
import assert from 'node:assert/strict'

export const stations={
  feed:   [/^IN[123]$/,   'transfer','原料库','上料等待','到站','件'],
  load:   [/^ROB1$/,      'process','上料等待','上料位','纸张','张'],
  cover:  [/^ROB2$/,      'process','上料位','壳体位','壳体色号','色号'],
  screen: [/^ROB3$/,      'process','壳体位','屏幕位','屏幕色号','色号'],
  keys:   [/^ROB4$/,      'process','屏幕位','键盘位','键盘色号','色号'],
  loop:   [/^LOOP[1-4]$/, 'transfer','键盘位','卸料等待','到站','件'],
  unload: [/^ROB1$/,      'process','卸料等待','卸料位','特征数','项'],
  output: [/^RET[123]$/,  'putaway','卸料位','成品库','归托完成','件']
}
export function taskFor(d){
  const matches=Object.entries(stations).filter(([, [device,action,from,to,metric,unit]])=>
    device.test(d.machine)&&d.action===action&&d.from===from&&d.to===to&&d.metric===metric&&d.unit===unit)
  assert.equal(matches.length,1,'Unmapped device contract: '+d.machine+' '+d.from+' → '+d.to)
  return matches[0][0]
}
export function drawing(program){
  assert.match(program,/^[123][RGB]-[456][RGB]-[789][RGB]$/)
  return program.split('-').map(([recipe,pen],i)=>({
    Recipe:recipe, OP:i+1, Color:' RGB'.indexOf(pen), ink:{R:'RED',G:'GREEN',B:'BLUE'}[pen]
  }))
}
