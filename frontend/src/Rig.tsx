import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Environment, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import { rs, type Detail, type Frame, type Node } from './api'
import { activeSim, clock, heldAt, letter, levels, useStore } from './store'

const MOVING = '#f0851f', LOST = '#d8404f', BLUE = '#1d5fd0', INK = '#13283d'
const H = 1.15, DROP = 1.3, STEP = 3, SLUG = 6
type V3 = [number, number, number]
interface Placed extends Node { pos: V3; r: number; cap: number }

const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p)
const glass = std({ color: '#d9ecf7', transparent: true, opacity: 0.15, roughness: 0.05, envMapIntensity: 1.3, depthWrite: false })
const tubeGlass = std({ color: '#86a9c2', transparent: true, opacity: 0.5, roughness: 0.1, depthWrite: false })
const moving = std({ color: '#ee7a0c', roughness: 0.45, envMapIntensity: 0.35 })
const safe = std({ color: '#0f9d76', roughness: 0.45, envMapIntensity: 0.35 })
const safePale = std({ color: '#7fd0b6', roughness: 0.45 })
const steel = std({ color: '#c3ced8', metalness: 0.75, roughness: 0.35 })
const dark = std({ color: '#25384c', roughness: 0.5, metalness: 0.15 })
const gold = std({ color: '#e3b04b', metalness: 0.75, roughness: 0.32 })
const lost = std({ color: LOST, roughness: 0.5 })
const white = std({ color: '#ffffff', roughness: 0.7 })
const sky = std({ color: '#4d8fdc', roughness: 0.6 })
const cloud = std({ color: '#ffffff', roughness: 1, emissive: '#dcecf9', emissiveIntensity: 0.45 })
const note = std({ color: '#f2a0a8', roughness: 0.8 })

/** Joins parts that never move on their own, so each model is a handful of draw calls. */
type Part = [THREE.BufferGeometry, V3?, V3?]
function join(parts: Part[]) {
  const g = parts.map(([p, at = [0, 0, 0], rot = [0, 0, 0]]) => {
    const q = p.index ? p.toNonIndexed() : p
    return q.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(...at))
  })
  return mergeGeometries(g)
}
const cyl = (a: number, b: number, h: number, n = 32) => new THREE.CylinderGeometry(a, b, h, n)
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z)
const Q = Math.PI / 2
const wheelGeo = join([[new THREE.TorusGeometry(0.16, 0.032, 8, 24)], ...[0, 1, 2].map((i): Part => [box(0.3, 0.034, 0.028), [0, 0, 0], [0, 0, (i * Math.PI) / 3]]), [cyl(0.05, 0.05, 0.06, 12), [0, 0, 0], [Q, 0, 0]]])
const tapGeo = join([[cyl(0.1, 0.1, 0.34, 16), [0, 0, 0], [0, 0, Q]], [cyl(0.035, 0.035, 0.26, 10), [0, 0, 0.12], [Q, 0, 0]]])
const coinGeo = join([[cyl(0.62, 0.62, 0.12, 48), [0, 0, 0], [Q, 0, 0]], ...[1, -1].flatMap((s): Part[] => [[new THREE.TorusGeometry(0.5, 0.035, 8, 40), [0, 0, 0.065 * s]], [box(0.38, 0.38, 0.05), [0, 0, 0.07 * s], [0, 0, Math.PI / 4]]])])
const keysGeo = join(Array.from({ length: 12 }, (_, i): Part => [box(0.07, 0.035, 0.085), [0.56 + (i % 3) * 0.1, 1.185 - (i % 3) * 0.021, -0.36 + Math.floor(i / 3) * 0.12], [0, 0, -0.2]]))
const lockGeo = join([[box(0.34, 0.28, 0.12)], [new THREE.TorusGeometry(0.115, 0.033, 8, 20, Math.PI), [0, 0.2, 0]], [cyl(0.033, 0.033, 0.08, 8), [0.115, 0.17, 0]], [cyl(0.033, 0.033, 0.08, 8), [-0.115, 0.17, 0]]])
const roof = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-1.05, 0), new THREE.Vector2(1.05, 0), new THREE.Vector2(0, 0.55)]), { depth: 1.5, bevelEnabled: false })
const bankWhite = join([[box(2.1, 0.12, 1.6), [0, 0.06, 0]], [box(1.95, 0.12, 1.45), [0, 0.18, 0]], ...[-0.72, -0.24, 0.24, 0.72].map((x): Part => [cyl(0.09, 0.1, 1.2, 14), [x, 0.84, 0.58]]), [box(2.0, 0.16, 1.5), [0, 1.52, 0]]])
const bankBlue = join([[box(1.6, 1.2, 0.95), [0, 0.84, -0.1]], [roof, [0, 1.6, -0.75]]])
const cloudGeo = join([[0, 0, 0, 0.9], [0.95, -0.12, 0.1, 0.65], [-0.95, -0.15, 0, 0.6], [0.35, 0.4, -0.1, 0.62], [1.55, -0.28, 0, 0.36]].map(([x, y, z, r]): Part => [new THREE.SphereGeometry(r, 18, 12), [x, y, z]]))
const noteGeo = box(0.24, 0.026, 0.46)
const unit = cyl(1, 1, 1, 36), open = new THREE.CylinderGeometry(1, 1, 1, 36, 1, true)
const damp = (a: number, b: number, k: number, dt: number) => THREE.MathUtils.damp(a, b, k, Math.min(dt, 0.05))

function layout(d: Detail, frames: Frame[]) {
  const last = Math.max(...d.nodes.map(n => n.depth))
  const inflow: Record<string, number> = {}
  for (const f of frames) inflow[f.dst] = (inflow[f.dst] ?? 0) + f.stolen
  const rows: Node[][] = Array.from({ length: last + 1 }, () => [])
  d.nodes.forEach(n => rows[n.depth].push(n))
  const z: Record<string, number> = {}
  const nodes: Placed[] = []
  rows.forEach((row, depth) => {
    // Sort each terrace by where its money comes from, so tubes rarely cross.
    const pull = (n: Node) => {
      const src = frames.filter(f => f.dst === n.id && f.src in z)
      const w = src.reduce((a, f) => a + f.stolen, 0)
      return w ? src.reduce((a, f) => a + z[f.src] * f.stolen, 0) / w : 0
    }
    row = row.map(n => ({ n, k: pull(n) })).sort((a, b) => a.k - b.k).map(x => x.n)
    const gap = depth === last ? 3.4 : Math.min(2.2, 9 / Math.max(1, row.length))
    row.forEach((n, i) => {
      z[n.id] = (i - (row.length - 1) / 2) * gap
      const cap = Math.max(inflow[n.id] ?? d.loss, d.loss * 0.004)
      nodes.push({ ...n, cap, r: Math.min(0.95, Math.max(0.27, 0.95 * Math.sqrt(cap / d.loss))), pos: [(depth - last / 2) * STEP, (last - depth) * DROP, z[n.id]] })
    })
  })
  const zs = nodes.map(n => Math.abs(n.pos[2]))
  return { nodes, last, half: Math.max(...zs) + 1.15 }
}

const tile = (() => {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128)
  g.strokeStyle = '#dde7f0'; g.lineWidth = 3; g.strokeRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
})()
const stairMat = std({ map: tile, vertexColors: true, roughness: 0.6 })
const lipMat = std({ vertexColors: true, roughness: 0.5 })
const paint = (g: THREE.BufferGeometry, pick: (i: number) => string) => {
  const n = g.attributes.position.count, out = new Float32Array(n * 3), c = new THREE.Color()
  for (let i = 0; i < n; i++) c.set(pick(i)).toArray(out, i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(out, 3))
  return g
}

function Sign({ name, danger, at }: { name: string; danger: boolean; at: V3 }) {
  const map = useMemo(() => screen(g => { g.fillStyle = danger ? '#b92b3b' : '#1b4f8f'; g.font = `700 74px ${face}`; g.textBaseline = 'middle'; g.fillText(name, 6, 66) }, 512, 128), [name, danger])
  useEffect(() => () => map.dispose(), [map])
  return <mesh position={at}><planeGeometry args={[2.55, 0.64]} /><meshBasicMaterial map={map} transparent toneMapped={false} /></mesh>
}

/** The whole staircase is two draw calls: tiles and coloured edges. */
function Stairs({ last, half }: { last: number; half: number }) {
  const [body, lips] = useMemo(() => {
    const blocks: THREE.BufferGeometry[] = [], edges: THREE.BufferGeometry[] = []
    for (let d = 0; d <= last; d++) {
      const top = (last - d) * DROP, h = top + 0.5, x = (d - last / 2) * STEP, danger = d === last
      const g = box(STEP, h, half * 2).toNonIndexed()
      // Six vertices per face, in the order +x -x +y -y +z -z.
      const uv = g.attributes.uv
      for (let i = 0; i < uv.count; i++) {
        const f = Math.floor(i / 6)
        uv.setXY(i, uv.getX(i) * Math.round((f < 2 ? half * 2 : STEP) / 0.5), uv.getY(i) * Math.max(1, Math.round((f === 2 || f === 3 ? half * 2 : h) / 0.5)))
      }
      paint(g, i => { const f = Math.floor(i / 6); return f < 2 ? (danger ? '#ffd9dc' : '#bcd8f2') : f < 4 ? (danger ? '#fbdfe1' : '#ffffff') : danger ? '#ffe3e5' : '#d5e8fa' })
      blocks.push(g.translate(x, top - h / 2, 0))
      const lip = join([[box(STEP + 0.04, 0.09, 0.09), [x, top - 0.03, half]], [box(0.09, 0.09, half * 2 + 0.05), [x + STEP / 2, top - 0.03, 0]]])
      edges.push(paint(lip, () => (danger ? LOST : '#6ea9e6')))
    }
    return [mergeGeometries(blocks), mergeGeometries(edges)]
  }, [last, half])
  useEffect(() => () => { body.dispose(); lips.dispose() }, [body, lips])
  return (
    <>
      <mesh geometry={body} material={stairMat} castShadow receiveShadow />
      <mesh geometry={lips} material={lipMat} />
      {Array.from({ length: last + 1 }, (_, d) => <Sign key={d} danger={d === last} name={d === 0 ? 'Victim' : d === last ? 'Cash out' : `Hop ${d}`} at={[(d - last / 2) * STEP, (last - d) * DROP - 0.36, half + 0.012]} />)}
    </>
  )
}

function Valve({ id, r }: { id: string; r: number }) {
  const wheel = useRef<THREE.Mesh>(null), padlock = useRef<THREE.Mesh>(null)
  const on = useStore(s => heldAt(s, id))
  const planned = useStore(s => !!s.plan && s.picked.has(id))
  useFrame(({ invalidate }, dt) => {
    const turn = on ? Math.PI * 2.5 : 0
    if (wheel.current) {
      wheel.current.rotation.z = damp(wheel.current.rotation.z, turn, 3, dt)
      if (Math.abs(wheel.current.rotation.z - turn) > 0.01) invalidate() // keep drawing until it settles
    }
    const p = padlock.current
    if (!p) return
    p.scale.setScalar(Math.max(0.001, damp(p.scale.x, on ? 1.25 : 0, 6, dt)))
    p.visible = p.scale.x > 0.02
  })
  return (
    <group position={[r + 0.24, 0.2, 0]}>
      <mesh ref={padlock} geometry={lockGeo} material={gold} position={[-r * 0.62 - 0.24, 0.38, r * 0.78 + 0.1]} rotation={[0, 0.4, 0]} scale={0.001} visible={false} />
      <mesh ref={wheel} geometry={wheelGeo} position={[0, 0, 0.27]} scale={on || planned ? 1.7 : 1.25} material={on ? safe : planned ? safePale : steel} />
    </group>
  )
}

function useLevel(id: string) {
  return useStore(s => {
    const sim = activeSim(s)
    return s.detail && sim ? Math.round(levels(sim.frames, s.detail.victim, s.detail.loss, s.t)[id] ?? 0) : 0
  })
}

function Vessel({ n }: { n: Placed }) {
  const fluid = useRef<THREE.Mesh>(null)
  const v = useLevel(n.id)
  const on = useStore(s => heldAt(s, n.id))
  const planned = useStore(s => !!s.plan && s.picked.has(n.id))
  const selected = useStore(s => s.selected === n.id)
  const select = useStore(s => s.select)
  const fill = Math.min(1, Math.max(0, v / n.cap))
  const { r } = n
  const [metal, ring] = useMemo(() => [join([[cyl(r + 0.09, r + 0.12, 0.08, 36), [0, 0.04, 0]], [cyl(0.13, 0.13, 0.14, 16), [0, 0.1 + H, 0]], [tapGeo.clone(), [r + 0.24, 0.2, 0]]]), new THREE.TorusGeometry(r, 0.045, 8, 36)], [r])
  useEffect(() => () => { metal.dispose(); ring.dispose() }, [metal, ring])
  useFrame(({ invalidate }, dt) => {
    const m = fluid.current
    if (!m) return
    const goal = Math.max(0.0001, fill * (H - 0.08)), h = damp(m.scale.y, goal, 5, dt)
    if (Math.abs(h - goal) > 0.002) invalidate()
    m.scale.y = h
    m.position.y = 0.09 + h / 2
    m.visible = h > 0.004
  })
  return (
    <group position={n.pos} onClick={e => { e.stopPropagation(); select(selected ? null : n.id) }} onPointerOver={() => { document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
      <mesh geometry={metal} material={steel} castShadow receiveShadow />
      <mesh ref={fluid} geometry={unit} scale={[r * 0.93, 0.0001, r * 0.93]} material={on ? safe : moving} />
      <mesh geometry={open} scale={[r, H, r]} position={[0, 0.08 + H / 2, 0]} material={glass} renderOrder={3} castShadow />
      <mesh geometry={ring} position={[0, 0.08 + H, 0]} rotation={[Q, 0, 0]} material={on ? safe : planned ? safePale : steel} />
      {selected && <mesh position={[0, 0.012, 0]} rotation={[-Q, 0, 0]}><ringGeometry args={[r + 0.2, r + 0.3, 48]} /><meshBasicMaterial color={BLUE} /></mesh>}
      <Valve id={n.id} r={r} />
    </group>
  )
}

function screen(draw: (g: CanvasRenderingContext2D) => void, w = 256, h = 512) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  draw(c.getContext('2d')!)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
const face = '"Schibsted Grotesk Variable", sans-serif'

function Phone({ n, loss }: { n: Placed; loss: number }) {
  const map = useMemo(() => screen(g => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 512)
    g.fillStyle = BLUE; g.fillRect(0, 0, 256, 236)
    g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 108, 44, 0, 7); g.fill()
    g.strokeStyle = BLUE; g.lineWidth = 11; g.lineCap = 'round'; g.lineJoin = 'round'
    g.beginPath(); g.moveTo(108, 109); g.lineTo(123, 124); g.lineTo(150, 93); g.stroke()
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = `600 25px ${face}`; g.fillText('Payment sent', 128, 198)
    g.fillStyle = INK; g.font = `700 43px ${face}`; g.fillText(rs(loss), 128, 308)
    g.fillStyle = '#5b6f82'; g.font = `500 20px ${face}`; g.fillText('to a scammer', 128, 344)
    g.fillStyle = '#e6eef5'; g.beginPath(); g.roundRect(34, 420, 188, 50, 12); g.fill()
    g.fillStyle = INK; g.font = `600 20px ${face}`; g.fillText('Report a scam', 128, 452)
  }), [loss])
  useEffect(() => () => map.dispose(), [map])
  return (
    <group position={n.pos}>
      <mesh position={[0, 0.06, 0]} material={steel} castShadow receiveShadow><cylinderGeometry args={[0.66, 0.72, 0.12, 48]} /></mesh>
      <group position={[0, 1.42, 0]} rotation={[0, 0.62, 0]}>
        <group rotation={[-0.12, 0, 0]}>
          <RoundedBox args={[1.28, 2.55, 0.15]} radius={0.075} smoothness={3} material={dark} castShadow />
          <mesh position={[0, 0, 0.079]}><planeGeometry args={[1.16, 2.38]} /><meshBasicMaterial map={map} toneMapped={false} /></mesh>
          <mesh position={[0, 1.1, 0.082]} material={dark}><capsuleGeometry args={[0.035, 0.2, 4, 10]} /></mesh>
          <mesh position={[0.65, 0.45, 0]} material={steel}><boxGeometry args={[0.03, 0.34, 0.05]} /></mesh>
        </group>
      </group>
    </group>
  )
}

function Notes({ share }: { share: number }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const o = new THREE.Object3D(), m = ref.current!
    for (let i = 0; i < 60; i++) {
      o.position.set(0.78 + Math.sin(i * 7.3) * 0.17, 0.02 + Math.floor(i / 3) * 0.032, (i % 3 - 1) * 0.42 + Math.cos(i * 4.1) * 0.06)
      o.rotation.y = Math.sin(i * 12.9) * 0.6
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
    }
    m.instanceMatrix.needsUpdate = true
  }, [])
  useEffect(() => { ref.current!.count = Math.min(60, Math.round(share * 60)) }, [share])
  return <instancedMesh ref={ref} args={[noteGeo, note, 60]} frustumCulled={false} />
}

function Atm({ n, loss }: { n: Placed; loss: number }) {
  const v = useLevel(n.id)
  const map = useMemo(() => screen(g => {
    g.fillStyle = INK; g.fillRect(0, 0, 256, 192)
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `700 30px ${face}`; g.fillText('Take your cash', 128, 84)
    ;[0, 1].forEach(i => { g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(24 + i * 112, 122, 96, 34) })
  }, 256, 192), [])
  return (
    <group position={n.pos} rotation={[0, -0.85, 0]}>
      <RoundedBox args={[1.1, 2.5, 1.5]} radius={0.07} position={[-0.1, 1.25, 0]} material={lost} castShadow receiveShadow />
      <RoundedBox args={[1.3, 0.42, 1.56]} radius={0.06} position={[0, 2.42, 0]} material={dark} castShadow />
      <mesh position={[0.46, 1.68, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[1.12, 0.78]} /><meshStandardMaterial map={map} emissive="#fff" emissiveMap={map} emissiveIntensity={0.45} /></mesh>
      <RoundedBox args={[0.46, 0.09, 1.3]} radius={0.03} position={[0.62, 1.12, 0]} rotation={[0, 0, -0.2]} material={dark} castShadow />
      <mesh geometry={keysGeo} material={steel} />
      <mesh position={[0.46, 0.72, 0]} material={dark}><boxGeometry args={[0.05, 0.13, 0.84]} /></mesh>
      <mesh position={[0.5, 0.63, 0]} material={steel}><boxGeometry args={[0.1, 0.04, 0.92]} /></mesh>
      <Notes share={v / loss} />
    </group>
  )
}

function Exchange({ n }: { n: Placed }) {
  const coin = useRef<THREE.Group>(null)
  const v = useLevel(n.id)
  const speed = useRef(0)
  const old = useRef(v)
  useFrame((_, dt) => {
    if (v > old.current) speed.current = 9
    old.current = v
    speed.current = damp(speed.current, 0, 1.6, dt)
    if (coin.current) coin.current.rotation.y += speed.current * Math.min(dt, 0.05)
  })
  return (
    <group position={n.pos}>
      <RoundedBox args={[1.2, 1.2, 1.2]} radius={0.08} position={[0, 0.6, 0]} material={lost} castShadow receiveShadow />
      <mesh position={[0, 1.24, 0]} material={steel}><cylinderGeometry args={[0.42, 0.5, 0.1, 40]} /></mesh>
      <group ref={coin} position={[0, 1.98, 0]} rotation={[0, 0.9, 0]}>
        <mesh geometry={coinGeo} material={gold} castShadow />
      </group>
    </group>
  )
}

/** Payments along each tube, looked up once per playback instead of searched every frame. */
const lanes = new WeakMap<Frame[], Map<string, Frame[]>>()
function lane(frames: Frame[], key: string) {
  let m = lanes.get(frames)
  if (!m) {
    m = new Map()
    for (const f of frames) if (f.stolen > 1) { const k = f.src + '>' + f.dst; const l = m.get(k); l ? l.push(f) : m.set(k, [f]) }
    lanes.set(frames, m)
  }
  return m.get(key)
}

const slugShader = {
  vertexShader: `varying vec2 vUv; varying vec3 vN; void main(){ vUv=uv; vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform float head; uniform float tail; uniform vec3 color; varying vec2 vUv; varying vec3 vN;
    void main(){ if(vUv.x>head||vUv.x<tail) discard; float l=.62+.5*max(0.,dot(vN,normalize(vec3(.3,.9,.5)))); float s=pow(max(0.,dot(vN,normalize(vec3(.2,.7,.8)))),24.); gl_FragColor=vec4(color*l+s*.35,1.);
    #include <colorspace_fragment>
    }`,
}

function route(a: Placed, b: Placed) {
    const from = a.kind === 'victim' ? new THREE.Vector3(a.pos[0] + 0.6, a.pos[1] + 0.1, a.pos[2]) : new THREE.Vector3(a.pos[0] + a.r + 0.4, a.pos[1] + 0.2, a.pos[2])
    const to = b.kind === 'account' ? new THREE.Vector3(b.pos[0], b.pos[1] + H + 0.16, b.pos[2]) : new THREE.Vector3(b.pos[0] - 0.62, b.pos[1] + 0.9, b.pos[2])
    const back = to.x < from.x + 0.3 // money sent sideways or back up the terraces
    const lift = back ? 1.6 : 0.15
    const c = b.kind === 'account'
      ? new THREE.CubicBezierCurve3(from, new THREE.Vector3(from.x + 0.9, from.y + lift, from.z), new THREE.Vector3(to.x, Math.max(to.y + 0.75, from.y * 0.4 + to.y * 0.6 + lift), to.z), to)
      : new THREE.CubicBezierCurve3(from, new THREE.Vector3(from.x + 1.3, from.y + 0.2, from.z), new THREE.Vector3(to.x - 1.3, to.y + 0.3, to.z), to)
    return c
}

/** Every glass tube in the scene, joined into one mesh. */
function Tubes({ pipes }: { pipes: { a: Placed; b: Placed }[] }) {
  const g = useMemo(() => (pipes.length ? mergeGeometries(pipes.map(p => new THREE.TubeGeometry(route(p.a, p.b), 36, 0.062, 8))) : null), [pipes])
  useEffect(() => () => g?.dispose(), [g])
  return g && <mesh geometry={g} material={tubeGlass} renderOrder={2} />
}

function Flowing({ a, b }: { a: Placed; b: Placed }) {
  const inner = useMemo(() => new THREE.TubeGeometry(route(a, b), 36, 0.05, 7), [a, b])
  const uniforms = useMemo(() => ({ head: { value: 0 }, tail: { value: 0 }, color: { value: new THREE.Color(MOVING) } }), [])
  useEffect(() => () => inner.dispose(), [inner])
  const mesh = useRef<THREE.Mesh>(null)
  useFrame(() => {
    const s = useStore.getState(), sim = activeSim(s)
    let p = -1
    const t = clock.t
    for (const f of (sim && lane(sim.frames, a.id + '>' + b.id)) ?? []) {
      if (f.t > t) break
      if (t - f.t < SLUG) p = (t - f.t) / SLUG
    }
    if (mesh.current) mesh.current.visible = p >= 0
    if (p < 0) return
    uniforms.head.value = p * 1.6
    uniforms.tail.value = p * 1.6 - 0.6
  })
  return <mesh ref={mesh} geometry={inner} visible={false}><shaderMaterial args={[{ ...slugShader, uniforms }]} /></mesh>
}

/* Labels are plain DOM over the canvas; Pins moves them to follow the camera. */
const pins = new Map<string, HTMLDivElement>()
const at = new THREE.Vector3()

function Pins({ nodes }: { nodes: Placed[] }) {
  useFrame(({ camera, size }) => {
    for (const n of nodes) {
      const el = pins.get(n.id)
      if (!el) continue
      at.set(n.pos[0], n.pos[1] + (n.kind === 'account' ? H + 0.5 : 3.05), n.pos[2]).project(camera)
      el.style.transform = `translate(-50%,-50%) translate(${((at.x + 1) / 2) * size.width}px,${((1 - at.y) / 2) * size.height}px)`
      el.style.zIndex = String(Math.round((1 - at.z) * 100000))
    }
  })
  return null
}

function Tag({ n }: { n: Placed }) {
  const v = useLevel(n.id)
  const on = useStore(s => heldAt(s, n.id))
  const planned = useStore(s => !!s.plan && s.picked.has(n.id))
  const spared = useStore(s => !!s.plan && s.plan.spared.some(x => x.account === n.id))
  const selected = useStore(s => s.selected === n.id)
  const innocent = useStore(s => !!s.detail && s.t >= s.detail.window && s.holds.length > 0 && !!s.base?.innocent.includes(n.id))
  const full = v > 50
  const name = useStore(s => (s.detail ? letter(s.detail, n.id) : ''))
  let cls = '', body = null
  if (n.kind === 'victim') { cls = ' place'; body = 'Victim' }
  else if (n.kind !== 'account') {
    const place = n.kind === 'atm' ? 'Cash machine' : 'Crypto exchange'
    cls = full ? ' place lost' : ' place'
    body = full ? <><b>{rs(v)}</b><span>{n.kind === 'atm' ? 'lost as cash' : 'lost to crypto'}</span></> : place
  } else if (full || on || planned || selected) {
    const note = innocent ? 'innocent' : on ? 'locked' : planned ? 'lock this' : spared ? 'leave' : ''
    cls = (on ? ' held' : planned ? ' planned' : '') + (selected ? ' sel' : '')
    body = <><i>{name}</i><b>{rs(v)}</b>{note && <span>{note}</span>}</>
  }
  return <div className="pin" ref={el => { if (el) pins.set(n.id, el); return () => { if (pins.get(n.id) === el) pins.delete(n.id) } }}>{body && <div className={'tag' + cls}>{body}</div>}</div>
}

function Shot({ last, half }: { last: number; half: number }) {
  const { camera, size, controls } = useThree()
  const intro = useStore(s => s.intro)
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera
    if (!size.width || !size.height) return
    const aspect = size.width / size.height
    const wide = ((last + 1) * STEP) / 2 + half * 0.55
    const tall = (last * DROP) / 2 + half * 0.55 + 1.7
    const f = Math.tan((cam.fov * Math.PI) / 360)
    const dist = Math.max(wide / (f * aspect), tall / f) * 1.04 + half * 0.3
    const mid = new THREE.Vector3(0, (last * DROP) / 2 + 0.3, 0)
    cam.position.copy(mid).add(new THREE.Vector3(0.42, 0.5, 1).normalize().multiplyScalar(dist))
    // While the opening title is up on a wide screen, push the rig to the right of it.
    if (intro && aspect > 1.2) cam.setViewOffset(size.width, size.height, -size.width * 0.17, 0, size.width, size.height)
    else cam.clearViewOffset()
    cam.lookAt(mid)
    cam.updateProjectionMatrix()
    const o = controls as unknown as { target: THREE.Vector3; update(): void } | null
    if (o) { o.target.copy(mid); o.update() }
  }, [camera, size.width, size.height, controls, last, half, intro])
  return null
}

/** Draws only while something is changing, and lowers the resolution if the machine can't keep up. */
function Pace({ scene }: { scene: string }) {
  const { gl, invalidate, setDpr } = useThree()
  const awake = useRef(0), slow = useRef({ n: 0, sum: 0, dpr: Math.min(window.devicePixelRatio, 1.5) })
  useEffect(() => {
    const wake = () => { awake.current = performance.now() + 1800; invalidate() }
    wake()
    return useStore.subscribe(wake)
  }, [invalidate])
  // Nothing that casts a shadow ever moves, so draw the shadows once per case.
  useEffect(() => { gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true; invalidate() }, [gl, scene, invalidate])
  // Priority 1 hands drawing to us, so playback draws once per clock step instead of once per screen refresh.
  const drawn = useRef(-1), last = useRef(0)
  useFrame(({ gl, scene: world, camera }) => {
    const busy = useStore.getState().playing
    if (busy || performance.now() < awake.current) invalidate()
    if (busy && drawn.current === clock.t) return
    drawn.current = clock.t
    gl.render(world, camera)
    const s = slow.current
    const now = performance.now(), gap = (now - last.current) / 1000
    last.current = now
    if (!busy || gap > 0.25) return
    s.sum += gap
    if (++s.n < 45) return
    if (s.sum / s.n > 0.024 && s.dpr > 0.8) { s.dpr = Math.max(0.8, s.dpr - 0.25); setDpr(s.dpr) }
    s.n = s.sum = 0
  }, 1)
  return null
}

export default function Rig() {
  const detail = useStore(s => s.detail), base = useStore(s => s.base), select = useStore(s => s.select)
  const l = useMemo(() => (detail && base ? layout(detail, base.frames) : null), [detail, base])
  const pipes = useMemo(() => {
    if (!l || !base) return []
    const by = new Map(l.nodes.map(n => [n.id, n]))
    const keys = new Set(base.frames.filter(f => f.stolen > 1).map(f => f.src + '>' + f.dst))
    return [...keys].map(k => { const [a, b] = k.split('>'); return { k, a: by.get(a)!, b: by.get(b)! } }).filter(p => p.a && p.b)
  }, [l, base])
  if (!l || !detail) return null
  const extent = l.last * STEP
  return (<>
    <Canvas frameloop="demand" shadows="percentage" dpr={[1, 1.5]} camera={{ fov: 28, near: 1, far: 140 }} gl={{ alpha: true, antialias: true, powerPreference: 'high-performance', toneMapping: THREE.NeutralToneMapping }} onPointerMissed={() => select(null)} aria-label="3D model of the money trail. The panel lists the same accounts as text.">
      <Pace scene={detail.id} />
      <Pins nodes={l.nodes} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[-7, 17, 11]} intensity={2.1} castShadow shadow-mapSize={[1536, 1536]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-camera-left={-extent} shadow-camera-right={extent} shadow-camera-top={extent} shadow-camera-bottom={-extent} shadow-camera-far={60} />
      <Environment resolution={128} frames={1}>
        <color attach="background" args={['#c4d8e8']} />
        <Lightformer intensity={3} position={[0, 6, 4]} scale={[10, 3, 1]} />
        <Lightformer intensity={2} position={[-6, 2, 2]} rotation={[0, Math.PI / 2, 0]} scale={[8, 2, 1]} />
        <Lightformer intensity={0.6} color="#34506b" position={[6, 0, 2]} rotation={[0, -Math.PI / 2, 0]} scale={[8, 5, 1]} />
      </Environment>
      <group key={detail.id}>
        <Stairs last={l.last} half={l.half} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.5, 0]} receiveShadow><planeGeometry args={[120, 120]} /><shadowMaterial opacity={0.16} color="#1b3f63" /></mesh>
        {l.half > 2.6 && <group position={[(-l.last / 2) * STEP - 0.15, l.last * DROP, -l.half + 1.05]} scale={0.95}><mesh geometry={bankWhite} material={white} castShadow receiveShadow /><mesh geometry={bankBlue} material={sky} castShadow /></group>}
        {([[0.1, 1.12, -9, 1.35], [0.47, 0.72, -10, 1.0], [-0.72, 1.0, -9, 0.85]] as const).map(([x, y, z, k]) => <mesh key={x} geometry={cloudGeo} material={cloud} position={[x * extent, y * l.last * DROP, z]} scale={k} />)}
        {l.nodes.map(n => n.kind === 'victim' ? <Phone key={n.id} n={n} loss={detail.loss} /> : n.kind === 'atm' ? <Atm key={n.id} n={n} loss={detail.loss} /> : n.kind === 'exchange' ? <Exchange key={n.id} n={n} /> : <Vessel key={n.id} n={n} />)}
        <Tubes pipes={pipes} />
        {pipes.map(p => <Flowing key={p.k} a={p.a} b={p.b} />)}
      </group>
      <OrbitControls makeDefault enablePan={false} minDistance={9} maxDistance={60} minPolarAngle={0.3} maxPolarAngle={1.45} minAzimuthAngle={-0.7} maxAzimuthAngle={1.4} />
      <Shot last={l.last} half={l.half} />
    </Canvas>
    <div className="pins">{l.nodes.map(n => <Tag key={detail.id + n.id} n={n} />)}</div>
  </>)
}
