// Coordinates are fractions of the installed machine envelope, +Z towards
// the operator. The same assembly emits instanced stations and detailed GLBs.
const ivory=0xeff4f6, ink=0x213851, graphite=0x435c72, steel=0xa5b8c6,
  teal=0x128a91, cyan=0x4fe0ee, gold=0xffac36, green=0x147561, red=0xe74d40
const built=new Map()
export function station(kind,fine=false){
  const key=kind+fine
  if(built.has(key))return built.get(key)
  const base=[],tool=[]
  const b=(...p)=>base.push(p),t=(...p)=>tool.push(p)
  const front=(x,y,z,w,h,c)=>b(x,y,z,w,h,.018,c)
  const panel=(x,y,z)=>{
    front(x,y,z,.137,.236,graphite)
    front(x,y+.034,z+.012,.11,.121,ink)
    front(x,y+.044,z+.022,.09,.064,cyan)
    if(fine){
      for(let i=-2;i<=2;i++){
        for(let j=0;j<2;j++)front(x+.021*i,y-.047-.019*j,z+.012,.014,.013,steel)
        front(x+.016*i,y+.031+Math.abs(i)*.008,z+.034,.009,.027,teal)
      }
      b(x+.04,y-.093,z+.023,.024,.03,.025,red,'z')
      front(x-.021,y-.091,z+.012,.05,.01,gold)
    }
  }
  const pcb=(f,x,y,z,w=.32,d=.32)=>{
    f(x,y,z,w,.016,d,green)
    f(x,y+.02,z,w*.32,.03,d*.36,ink)
    for(const dir of [-1,1]){
      f(x+w*.36*dir,y+.016,z,w*.13,.016,d*.79,gold)
      if(fine)for(let i=-3;i<=3;i++){
        f(x+w*.23*dir,y+.02,z+d*.098*i,w*.052,.022,d*.056,steel)
        f(x+w*.36*dir,y+.029,z+d*.095*i,w*.116,.012,d*.04,ivory)
      }
    }
  }
  // Base, access panels, levelling feet, controls and signal tower.
  const open=['bench','pack','probe','test','fct','flash','repair','press','torque'].includes(kind)
  const belt=kind==='reflow'
  const deck=open ? .38 : .445
  b(0,.08,0,.93,.082,.86,ink)
  b(0,deck/2+.045,0,.96,deck-.09,.87,ivory)
  b(0,deck,0,.99,.043,.91,graphite)
  const bays=belt?6:3
  for(let i=0;i<bays;i++){
    const x=.928*((i+.5)/bays-.5)
    front(x,.255,.44,.926/bays-.009,.25,i===0?graphite:steel)
    front(x,.25,.452,.926/bays-.022,.23,i===0?graphite:ivory)
    if(fine){
      front(x,.326,.466,.072,.013,ink)
      for(let n=0;n<6;n++)front(x,.172+.014*n,.464,.102,.005,i===0?steel:graphite)
      front(x+.056,.178,.469,.014,.03,gold)
    }
  }
  for(const x of [-.422,.422])for(const z of [-.36,.36]){
    b(x,.024,z,.079,.045,.079,graphite,'y')
    if(fine)b(x,.06,z,.034,.066,.034,steel,'y')
  }
  if(fine){
    for(const side of [-1,1])for(let i=0;i<8;i++)b(.481*side,.2+i*.016,0,.008,.007,.34,graphite)
    b(.4,.901,-.302,.025,.14,.025,ink,'y')
    if(kind==='press'||kind==='torque')b(.4,.61,-.302,.024,.462,.024,ink,'y')
    for(let i=0;i<3;i++)b(.4,.935+i*.024,-.302,.036,.021,.036,[teal,gold,red][i],'y')
  }
  if(kind==='turn'){
    b(0,.53,-.11,.935,.105,.582,steel)
    b(-.367,.672,-.094,.216,.466,.648,teal)
    b(-.364,.913,-.104,.245,.036,.669,graphite)
    b(.373,.63,-.04,.141,.24,.49,teal)
    for(const z of [-.18,.18])b(.01,.59,z,.838,.04,.048,graphite)
    b(-.211,.733,0,.121,.224,.27,'round')
    b(.084,.734,0,.523,.091,.113,'round')
    b(.084,.509,.285,.706,.038,.055,'round')
    t(.105,.61,.22,.177,.108,.29,graphite)
    t(.105,.693,.177,.084,.099,.119,gold)
    panel(-.335,.26,.47)
  }else if(kind==='saw'){
    b(.01,.538,.098,.802,.105,.396,steel)
    for(const x of [-.32,.32])b(x,.669,-.235,.145,.44,.23,graphite)
    t(0,.805,-.148,.929,.207,.438,teal)
    for(const x of [-.317,.317])t(x,.805,.088,.167,.186,.068,ink)
    t(0,.669,.023,.686,.012,.028,steel)
    b(.088,.613,.24,.751,.069,.12,'round')
    for(const x of [-.17,.17])b(x,.612,.107,.072,.104,.19,gold)
    panel(.3,.26,.47)
  }else if(kind==='grind'){
    b(0,.686,-.284,.325,.505,.253,teal)
    b(0,.828,-.078,.477,.176,.378,steel)
    b(0,.747,.082,.246,.24,.14,graphite)
    b(0,.723,.188,.13,.165,.087,ink)
    t(0,.5,.09,.703,.094,.511,steel)
    t(0,.568,.09,.48,.052,.32,teal)
    panel(.291,.26,.47)
  }else if(kind==='mill'||kind==='wash'||kind==='furnace'){
    b(0,.65,-.345,.96,.444,.159,graphite)
    for(const x of [-.427,.427])b(x,.651,0,.115,.455,.875,ivory)
    b(0,.86,0,.964,.128,.873,ivory)
    b(0,.918,0,.977,.044,.885,teal)
    b(.31,.67,.341,.154,.427,.19,steel)
    panel(.32,.702,.45)
    b(-.08,.48,.04,.53,.055,.48,steel)
    if(kind==='furnace'){
      front(-.06,.635,.253,.52,.323,ink)
      for(let i=0;i<6;i++)front(-.06,.518+i*.046,.271,.46,.019,gold)
      t(-.064,.645,.315,.28,.06,.075,graphite)
      t(-.064,.645,.318,.055,.26,.08,graphite)
      t(-.064,.645,.37,.053,.057,.033,steel,'z')
    }else if(kind==='wash'){
      for(let i=-3;i<=3;i++)b(i*.074-.06,.517,0,.057,.059,.5,graphite,'z')
      t(-.078,.745,0,.4,.04,.084,teal)
      for(let i=-2;i<=2;i++)t(i*.078-.078,.68,0,.034,.108,.04,cyan,'y')
    }else{
      b(-.081,.728,0,.125,.164,.244,graphite)
      t(-.081,.614,0,.08,.118,.14,steel,'y')
      t(-.081,.548,.054,.036,.047,.037,gold)
    }
  }else if(belt){
    b(0,.5,0,1,.073,.74,ink)
    for(let i=0;i<7;i++){
      const x=(i-3)*.131
      b(x,.686,-.04,.127,.363,.69,ivory)
      front(x,.689,.307,.106,.174,graphite)
      front(x,.689,.32,.095,.122,[cyan,gold,0xf37043,red,0xf37043,gold,cyan][i])
      b(x,.876,-.051,.122,.037,.67,teal)
      if(fine)for(let j=-3;j<=3;j++)b(x+j*.013,.9,-.05,.006,.014,.392,ink)
    }
    b(0,.541,.38,.99,.022,.135,steel)
    pcb(t,0,.56,.394,.098,.171)
    panel(.37,.234,.46)
  }else if(kind==='press'){
    // A guided ram and an upright flanged shaft on a locating fixture.
    for(const x of [-.29,.24]){
      b(x,.648,.03,.051,.51,.063,steel,'y')
      for(const y of [.436,.832])b(x,y,.03,.081,.056,.098,graphite,'y')
    }
    b(-.025,.878,.03,.658,.077,.347,teal)
    b(-.025,.934,.03,.135,.066,.174,graphite,'y')
    b(-.025,.427,.03,.598,.052,.421,ink)
    b(-.025,.477,.03,.304,.061,.356,steel,'y')
    b(-.025,.537,.03,.172,.071,.189,graphite,'y')
    b(-.025,.572,.03,.188,.043,.205,gold,'y')
    b(-.025,.598,.03,.063,.104,.082,steel,'y')
    t(-.025,.797,.03,.104,.23,.14,steel,'y')
    t(-.025,.725,.03,.493,.074,.197,teal)
    for(const x of [-.29,.24])t(x,.725,.03,.082,.104,.12,graphite,'y')
    t(-.025,.695,.03,.202,.049,.225,graphite,'y')
    b(.392,.569,-.153,.048,.367,.077,graphite)
    panel(.392,.714,-.082)
    if(fine){
      for(let j=0;j<8;j++)b(-.025+.119*Math.cos(j*Math.PI/4),.514,.03+.14*Math.sin(j*Math.PI/4),.021,.013,.029,ink,'y')
      for(const x of [-.34,.29]){
        b(x,.427,.327,.146,.059,.161,graphite)
        b(x,.469,.327,.049,.031,.061,teal,'y')
      }
      for(let i=-4;i<=4;i++)b(i*.058-.025,.879,.209,.039,.038,.014,i%2?gold:ink)
    }
  }else if(kind==='torque'){
    // Motor, transducer, bearing blocks, coupling and load brake.
    b(0,.427,.104,.911,.051,.451,graphite)
    for(const s of [-1,1]){
      b(.32*s,.509,.104,.214,.132,.27,ink)
      b(.33*s,.627,.104,.201,.214,.247,s<0?teal:graphite,'x')
      b(.222*s,.627,.104,.039,.24,.292,steel,'x')
      b(.131*s,.533,.104,.053,.163,.204,steel)
      b(.131*s,.627,.104,.057,.133,.156,ink,'x')
      if(fine)for(let i=0;i<7;i++)b((.274+i*.019)*s,.627,.104,.009,.228,.261,s<0?green:ink,'x')
    }
    t(0,.627,.104,.46,.061,.071,steel,'x')
    for(const x of [-.046,.046])t(x,.627,.104,.054,.167,.199,gold,'x')
    t(0,.627,.104,.042,.143,.163,ink,'x')
    for(let i=0;i<6;i++){
      const a=i*Math.PI/3
      t(0,.627+.071*Math.cos(a),.104+.084*Math.sin(a),.166,.024,.029,i===0?red:graphite,'x')
    }
    b(.019,.569,-.296,.048,.361,.069,graphite)
    b(.019,.763,-.274,.412,.195,.058,ink)
    for(let i=-6;i<=6;i++)b(.019+i*.027,.755,-.239,.016,.031+.093*Math.abs(Math.sin(i)),.016,cyan)
    panel(.34,.263,.472)
  }else if(open){
    for(const x of [-.413,.413])b(x,.622,-.238,.047,.501,.103,steel)
    b(0,.868,-.234,.904,.084,.144,teal)
    b(0,.812,-.207,.766,.022,.055,cyan)
    b(.364,.66,-.114,.037,.362,.111,graphite)
    panel(.367,.731,-.037)
    if(kind==='pack'){
      for(let j=-4;j<=4;j++)b(.098*j,.44,.102,.078,.077,.469,steel,'z')
      b(-.043,.567,.118,.346,.193,.417,0xcb985e)
      b(-.043,.569,.12,.05,.195,.43,0xf0ce89)
      t(-.043,.782,.01,.49,.104,.306,gold)
    }else{
      b(-.062,.45,.026,.537,.08,.551,ink)
      if(kind==='probe'){
        b(-.048,.556,.062,.34,.129,.138,steel,'x')
        t(0,.786,-.047,.082,.13,.41,graphite)
        t(0,.708,.103,.053,.09,.064,steel,'y')
        t(0,.642,.103,.015,.061,.02,red,'y')
      }else{
        pcb(b,-.062,.508,.086,.375,.367)
        if(['test','fct','flash'].includes(kind)){
          if(kind==='flash'){
            for(const s of [-1,1]){
              b(.298*s,.56,.103,.095,.14,.24,graphite)
              for(let j=-2;j<=2;j++)b(.298*s,.639,.104+j*.038,.079,.018,.025,cyan)
            }
          }
          if(kind==='fct'){
            b(0,.653,-.291,.47,.261,.041,ink)
            for(let j=-6;j<=6;j++)b(j*.029,.685,-.262,.017,.038+Math.abs(Math.sin(j))*.104,.019,cyan)
          }
          t(-.06,.745,0,.462,.076,.482,teal)
          for(let i=-3;i<=3;i++)t(i*.046-.062,.68,.082,.015,.07,.022,gold,'y')
        }else{
          if(kind==='repair'){
            b(.164,.714,-.074,.175,.154,.226,ink)
            b(.164,.733,.053,.137,.078,.03,cyan)
          }
          t(-.06,.756,.01,.084,.188,.14,kind==='repair'?gold:graphite)
          t(-.06,.644,.018,.024,.067,.034,steel,'y')
          b(-.34,.485,.234,.18,.083,.223,teal)
          for(let i=0;i<4;i++)b(.265+i*.048,.46,.209,.038,.116,.06,gold,'y')
        }
      }
    }
  }else{
    // SMT cell. Feeders face the operator, board rails run in X.
    const feeder=kind==='mount',printer=kind==='print'
    b(0,.644,-.367,.949,.397,.104,graphite)
    for(const x of [-.44,.44])b(x,.673,0,.07,.441,.773,ivory)
    b(0,.883,-.289,.967,.097,.261,ivory)
    b(0,.868,.341,.962,.069,.081,teal)
    for(const z of [-.144,.186])b(0,.511,z,.97,.044,.042,steel)
    pcb(b,.005,.531,.017)
    b(0,.798,-.173,.824,.039,.06,steel)
    t(0,.783,-.06,printer ? .29 : .15,.1,.39,graphite)
    t(0,.729,.048,printer ? .27 : .127,.091,.182,teal)
    if(printer)t(0,.629,.06,.369,.124,.049,steel)
    else if(feeder){
      for(let i=-1;i<=1;i++){
        t(i*.04,.656,.063,.027,.068,.032,steel,'y')
        t(i*.04,.611,.063,.015,.047,.015,gold,'y')
      }
      for(let i=-5;i<=5;i++){
        const x=i*.062
        b(x,.478,.325,.049,.067,.275,ink)
        b(x,.518,.33,.024,.024,.258,i%3?steel:gold)
        if(fine){
          b(x,.382,.428,.04,.141,.144,graphite,'x')
          b(x,.381,.433,.044,.081,.098,steel,'x')
          for(let j=0;j<6;j++)b(x,.535,.234+j*.038,.015,.009,.019,ivory)
        }
      }
    }else{
      t(0,.659,.052,.077,.079,.088,ink,'y')
      t(0,.613,.052,.065,.017,.074,cyan,'y')
      t(0,.58,.045,.015,.009,.306,cyan)
      if(kind==='aoi'){
        for(const x of [-.08,.08]){
          t(x,.67,.053,.051,.102,.075,ink,'y')
          t(x,.611,.053,.04,.017,.06,cyan,'y')
        }
        b(0,.926,.358,.944,.079,.107,graphite)
      }
    }
    panel(.386,.709,.402)
  }
  const part={base,tool}
  built.set(key,part)
  return part
}

// Translation keyframes relative to the parked tool. Clip time is normalized.
export function pathFor(clip,kind){
  if(kind==='saw'&&clip==='open')return [[0,0,0],[0,.09,0],[0,0,0]]
  switch(clip){
    case 'place':return [[-.25,0,.2],[-.25,-.06,.2],[-.25,0,.2],[.032,0,-.05],[.032,-.042,-.05],[.032,0,-.05],[-.25,0,.2]]
    case 'feed':return [[-.43,0,0],[.43,0,0]]
    case 'press':return [[0,0,0],[0,-.076,0],[0,-.076,0],[0,0,0]]
    case 'rinse':return [[0,0,-.18],[0,0,.19],[0,0,-.18]]
    case 'scan':case 'squeegee':case 'measure':case 'carriage-open':case 'open':
      return [[-.19,0,0],[.18,0,0],[-.19,0,0]]
    case 'contact':case 'seal':case 'drive':return [[0,0,0],[0,-.093,0],[0,-.093,0],[0,0,0]]
    default:return [[0,0,0],[0,0,0]]
  }
}
