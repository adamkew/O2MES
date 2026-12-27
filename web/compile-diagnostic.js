// Resolve only the submitted proposal. No selection by display label,
// list position or global step id, and no client-side manufacturing rules.
export function diagnosticPath(model,diagnostic,read=(obj,key)=>obj[key]){
  if(!Array.isArray(diagnostic?.path)||!diagnostic.path.length)return null
  const nodes=[]
  for(const {collection,key,value,ordinal,identity} of diagnostic.path){
    const children=model?.[collection]
    if(!Array.isArray(children))return null
    if(ordinal!==undefined){
      const child=children[ordinal-1]
      if(!Number.isInteger(ordinal)||!child||!identity||collection!=='scopes'||
        !['standard','part','step','recipe'].every(k=>typeof identity[k]==='string'&&read(child,k)===identity[k]))return null
      model=child;nodes.push(child);continue
    }
    const hits=value===false?children:children.filter(child=>read(child,key)===value)
    if(hits.length!==1)return null
    model=hits[0];nodes.push(model)
  }
  return nodes
}

export function sourceLocator(field,source,diagnostic){
  const {start,end}=diagnostic?.range||{}
  if(!field||field.value!==source||!Number.isInteger(start)||!Number.isInteger(end)||
     start<0||end<=start||end>source.length)return null
  return ()=>{
    if(field.value!==source)return
    field.setSelectionRange(start,end)
    field.focus()
    // Chrome can focus a textarea without revealing a programmatic range.
    // Measure the wrapped prefix with the editor's own metrics, never by
    // counting newlines or temporarily replacing the user's input.
    const mirror=field.cloneNode(false)
    mirror.removeAttribute('name');mirror.removeAttribute('id');mirror.inert=true
    mirror.style.cssText=`position:absolute;visibility:hidden;box-sizing:border-box;width:${field.offsetWidth}px;height:0;min-height:0`
    mirror.value=source.slice(0,start+1)
    field.after(mirror)
    field.scrollTop=mirror.scrollHeight-field.clientHeight/3
    mirror.remove()
  }
}

// Use the existing editor error region. Never auto-jump on a late reply.
export function offerLocation(region,locate,current,rules=[]){
  if(!region||!current())return
  const choices=locate?[['冲突对象',locate],...rules]:rules
  if(!choices.length)return
  const selector=document.createElement('select')
  if(rules.length){
    selector.setAttribute('aria-label','定位冲突对象或关联规则')
    for(const [name,action] of choices)selector.add(new Option(action===locate?name:`规则：${name}`))
    region.append(' ',selector)
  }
  const button=document.createElement('button')
  button.type='button';button.className='btn';button.textContent='定位对象'
  button.onclick=()=>{
    if(!button.isConnected||!current()){button.disabled=true;return}
    choices[Math.max(0,selector.selectedIndex)][1]()
  }
  region.append(' ',button)
  return button
}
