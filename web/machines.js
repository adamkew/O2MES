// Face, right wall, top. The artwork is self-contained inside each X6 node.
const shell = ['#dfebfa', '#99b1d1', '#f7fbff']
const blue = ['#3679f7', '#19449b', '#78b6ff']
const steel = ['#869fbe', '#516a91', '#bfcee2']
const base = ['#354f75', '#20395b', '#637e9f']
const wood = ['#ce8841', '#9d5e32', '#f3bd72']

// Shared oblique projection. Details are drawn in front-face coordinates.
function box(x, y, width, height, depth, [front, side, top], details = '') {
  const up = depth * .75
  return `<g transform="matrix(1 .2 0 1 ${x} ${y})">
    <path fill="${side}" d="M0 0l${depth} -${up}h${width}v${height}l-${depth} ${up}H0Z"/>
    <path fill="${top}" stroke="#718ebc" stroke-opacity=".28" stroke-width=".8"
      d="M0 0l${depth} -${up}h${width}l-${depth} ${up}Z"/>
    <path fill="${front}" d="M0 0h${width}v${height}H0Z"/>${details}
  </g>`
}

function consolePanel(x, y) {
  return box(x, y, 13, 21, 3, base, `
    <path fill="#0e2549" d="M1.5 2h10v8h-10z"/>
    <path fill="#42c9fa" d="M2.5 3h8v5.5h-8z"/>
    <path stroke="#d0f4ff" d="M3 4.5h6M3 6h4"/>
    <path stroke="#cdd9ef" stroke-width="1.6" stroke-dasharray="2 1.5" d="M2 12h9M2 15h9"/>
    <circle cx="4" cy="18.5" r="1.5" fill="#ffb93f"/>
    <circle cx="9.5" cy="18.5" r="1.4" fill="#ff6858"/>`)
}

function beacon(x, y) {
  return `<g transform="translate(${x} ${y})">
    <ellipse rx="3.4" ry="1.4" fill="#425b7b"/>
    <path stroke="#425b7b" stroke-width="2" d="M0 0v-5"/>
    <rect x="-2.4" y="-11" width="4.8" height="8" rx="1" fill="#16b597"/>
    <path fill="#ffb529" d="M-2.4 -8h4.8v2h-4.8z"/>
    <path stroke="#fb6261" stroke-width="2.5" d="M-2.4 -10h4.8"/>
  </g>`
}

const lathe = [
  box(9, 55, 62, 5, 19, base),
  box(5, 48, 66, 9, 21, blue, `
    <path fill="#265dc3" d="M6 2h24v5H6zm27 0h24v5H33z"/>
    <path stroke="#91c5ff" d="M15 3.5h6m21 0h6"/>`),
  box(5, 19, 66, 29, 21, shell, `
    <path fill="#3068da" d="M0 0h66v3H0zM0 3h10v26H0z"/>
    <path fill="#c6d6ed" d="M10 3h39v26H10z"/>
    <path fill="#f5faff" d="M11 4h18v24H11zm19 0h18v24H30z"/>
    <path fill="#15335b" d="M13 6h14v15H13zm19 0h14v15H32z"/>
    <path fill="#32659a" d="M13 6h13L14 21h-1zm19 0h9l-9 12z"/>
    <path fill="#83d5ff" opacity=".65" d="M13 6h5l-5 6zm19 0h5l-5 6z"/>
    <path stroke="#2363da" stroke-width="2.4" d="M23 24h4m5 0h4"/>
    <path stroke="#b6dfff" stroke-width="1.3" d="M2 7h6M2 10h6M2 13h6"/>`),
  '<path stroke="#6e88ac" stroke-width="1.5" d="M77 38l10-5m-10 8 10-5m-10 8 10-5"/>',
  consolePanel(56, 36),
  beacon(62, 20),
].join('')

const mill = [
  box(16, 57, 50, 6, 17, base),
  box(12, 49, 52, 11, 20, blue, `
    <path fill="#1d57c4" d="M5 2h41v7H5z"/>
    <path stroke="#90bcff" stroke-width="1.8" d="M20 4h10"/>`),
  box(12, 14, 52, 35, 20, shell, `
    <path fill="#b7cae5" d="M0 6h52v3H0z"/>
    <path fill="#143358" d="M8 6h35v29H8z"/>
    <path fill="#265280" d="M12 6h31v25H12z"/>
    <path fill="#193f6c" d="M12 6h31L12 31z"/>
    <path fill="#e7f3ff" d="M17 26h16l4-3H21z"/>
    <path fill="#92b6df" d="M17 26h16v3H17z"/>
    <path fill="#6e94bb" d="M12 29h27v3H12z"/>
    <path fill="#aac6e1" d="M18 9h14v4l-3 4h-8l-3-4z"/>
    <path fill="#edf6ff" d="M21 17h8v3h-8z"/>
    <path stroke="#ffbe40" stroke-width="2.5" d="M25 20v5"/>
    <path fill="#306edc" d="M2 8h4v27H2zm43 0h5v27h-5z"/>`),
  box(24, 12, 24, 12, 13, blue, `
    <path fill="#1f50ad" d="M3 2h18v7H3z"/>
    <path stroke="#8fc6ff" stroke-width="1.3" d="M6 4h12M6 7h12"/>`),
  '<path stroke="#526c90" stroke-width="3" d="M68 36h12v8"/>',
  consolePanel(73, 35),
  beacon(60, 18),
].join('')

const inspect = [
  box(12, 53, 8, 11, 5, base),
  box(51, 61, 8, 11, 25, base),
  box(6, 50, 53, 7, 31, blue),
  box(5, 45, 55, 6, 31, base),
  box(31, 15, 7, 17, 6, steel),
  box(32, 36, 20, 6, 9, shell, '<path fill="#6d90bd" d="M8 1h5v5H8z"/>'),
  box(75, 21, 7, 17, 6, shell),
  box(15, 18, 8, 24, 6, shell, '<path fill="#679af7" d="M1 0h2v24H1z"/>'),
  box(65, 28, 8, 24, 6, shell, '<path fill="#679af7" d="M1 0h2v24H1z"/>'),
  box(14, 10, 60, 10, 7, shell, '<path fill="#2868d9" d="M0 5h60v3H0z"/>'),
  '<path stroke="#173f69" stroke-width="2.5" d="M44 19v14"/><circle cx="44" cy="34" r="2" fill="#f04d55"/>',
  box(37, 10, 14, 14, 10, blue, '<path fill="#a4e1ff" d="M3 4h8v2H3z"/>'),
].join('')

function joint(x, y, radius) {
  return `<g transform="translate(${x} ${y})">
    <circle r="${radius}" cx="2" cy="2" fill="#b55719"/>
    <circle r="${radius}" fill="#ffb12b"/>
    <circle r="${radius * .68}" fill="#334e72"/>
    <circle r="${radius * .38}" fill="#a9c0da"/>
  </g>`
}

const robot = [
  box(10, 56, 34, 9, 16, base, '<path fill="#5576a0" d="M5 3h24v3H5z"/>'),
  '<ellipse cx="34" cy="54" rx="18" ry="7" fill="#182d4f"/>',
  '<path fill="#d56d17" d="M18 47v6a16 6 0 0 0 32 0v-6z"/>',
  '<ellipse cx="34" cy="47" rx="16" ry="6" fill="#ffc145"/>',
  '<path fill="none" stroke="#304d74" stroke-width="3" d="M27 49Q1 2 28 8L73 21"/>',
  '<path fill="none" stroke-linejoin="round" stroke="#c86315" stroke-width="16" d="M37 47L27 19 74 29"/>',
  '<path fill="none" stroke-linejoin="round" stroke="#ffa51b" stroke-width="15" d="M33 44L24 16 73 26"/>',
  '<path fill="none" stroke-linejoin="round" stroke="#ffdb70" stroke-width="4" d="M27 40L19 12 69 22"/>',
  '<path fill="#405b7d" d="M70 29h12v11H70z"/>',
  '<path fill="#192f52" d="M64 40h23v8l-4 5h-4l3-7v-2H69v2l3 7h-4l-4-5z"/>',
  joint(34, 43, 11), joint(24, 16, 11), joint(74, 26, 8),
].join('')

const pallet = [
  box(9, 59, 51, 5, 29, wood),
  box(9, 53, 51, 7, 29, base, '<path stroke="#edac5c" stroke-width="6" d="M3 0v7M25 0v7M48 0v7"/>'),
  box(6, 49, 55, 5, 30, wood),
].join('')

function billet(x, y) {
  return `<g transform="translate(${x} ${y})">
    <path fill="#7993b6" d="M-5 -6L23 -22Q27 -24 31 -19Q36 -13 31 -10L4 6Z"/>
    <path fill="#d9ebff" d="M-5 -6L23 -22Q26 -23 28 -21L0 -4Z"/>
    <path fill="#4b6a95" d="M6 0L33 -15L31 -10L4 6Z"/>
    <circle r="7.3" fill="#c2d7f1" stroke="#557599"/>
    <circle r="4.5" fill="#214168"/>
    <path fill="#3968a6" d="M-4 2l8-4A4.5 4.5 0 0 1-4 2"/>
  </g>`
}

const stock = [
  pallet,
  '<g transform="translate(0 6.5) scale(1 .91)">',
  '<path fill="#435e85" d="M18 44l17-27 26-15 18 32-29 16z"/>',
  billet(18, 44), billet(34, 47), billet(50, 50),
  billet(26, 31), billet(42, 34), billet(34, 18),
  '</g>',
].join('')

const pack = [
  pallet,
  box(11, 19, 48, 30, 26, ['#f9c274', '#cd8136', '#ffe2a9'], `
    <path fill="#cb8437" d="M19 0h10v9H19z"/>
    <path fill="#e3a554" d="M19 0l26-19.5h10L29 0z"/>
    <path fill="#fffaf0" d="M4 12h21v14H4z"/>
    <path stroke="#486386" stroke-width="1.4" d="M7 15h13M7 18h8"/>
    <path stroke="#192d47" stroke-width="4" stroke-dasharray="2 1 1 1" d="M7 22h15"/>
    <path fill="#8c5629" d="M31 18l3-4 3 4h-2v6h-2v-6zm7 0 3-4 3 4h-2v6h-2v-6zm-7 7h13v1H31z"/>`),
].join('')

const machines = { lathe, mill, inspect, robot, stock, pack }

export function machineIcon(kind) {
  const artwork = Object.hasOwn(machines, kind) ? machines[kind] : lathe
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 78" width="100%" height="100%" aria-hidden="true">
    <ellipse cx="49" cy="62" rx="45" ry="13" fill="#395f95" opacity=".09"/>
    <ellipse cx="49" cy="62" rx="38" ry="10" fill="#395f95" opacity=".08"/>
    ${artwork}
  </svg>`
}
