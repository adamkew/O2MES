// The five professional entries replace the old product switcher in the
// development workbench. Runtime and Operations remain technical routes.
export async function openDesk(page,desk){
  const key=({runtime:'engine',operations:'floor',studio:'dev'})[desk]||desk
  const help=page.locator('.wb.o2 [data-help-open]')
  if(await help.isVisible()){
    if(key==='dev')return page.locator('nav [data-tab-name=engineering]').click()
    await help.click()
    return page.locator(`[data-workspace-help] [data-act=desk][data-arg=${key}]`).click()
  }
  return page.locator(`#desks [data-arg=${key}]`).click()
}
