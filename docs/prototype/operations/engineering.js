import {ide,pick} from './shared.js'

// Keep the frame mounted when changing workspaces so the IDE retains its own
// draft, selection, undo history and dialogs. Never copy the project model.
let frame
const control=selector=>frame?.contentDocument?.querySelector('header '+selector)
function syncProject(){
  const field=control('[data-field=project]'),source=document.querySelector('#app.engineering .source')
  if(!field||!source)return
  const html=pick('project','切换工程',Array.from(field.options,o=>[o.value,o.text]),field.value)
  if(source.dataset.options===html)return
  const focused=source.contains(document.activeElement)
  source.dataset.options=html
  source.querySelector('label')?.remove()
  source.insertAdjacentHTML('beforeend',html)
  if(focused)source.querySelector('select').focus()
}
export function engineering(active){
  if(!frame&&active){
    frame=document.createElement('iframe');frame.title='制造工程 IDE';frame.id='engineering'
    frame.onload=()=>{
      new MutationObserver(syncProject).observe(frame.contentDocument.querySelector('#app'),{childList:true})
      syncProject()
    }
    frame.srcdoc=ide;document.body.append(frame)
  }
  if(frame)frame.hidden=!active
  if(active)syncProject()
}
export function project(id){
  const field=control('[data-field=project]')
  field.value=id;field.dispatchEvent(new Event('change',{bubbles:true}));syncProject()
}
export const explainIDE=()=>control('[data-id=help]')?.click()
