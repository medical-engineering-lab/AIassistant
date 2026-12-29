import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Space, Switch, Tag, Typography } from 'antd'
import { useI18n } from '../i18n'

export interface GraphChapter {
  id: number
  title: string
  order?: number
}
export interface GraphKp {
  id: number
  name: string
  chapter_id: number | null
  questionCount?: number
  master_level?: string
}

interface Props {
  courseName: string
  chapters: GraphChapter[]
  kps: GraphKp[]
  height?: number
  onPick?: (kp: GraphKp) => void
}

type Kind = 'course' | 'chapter' | 'kp'

interface Item {
  id: string
  label: string
  kind: Kind
  pos: THREE.Vector3
  radius: number
  color: THREE.Color
  extra?: string
  kpId?: number
  chapterId?: number
}

/** 球面均匀分布（fibonacci），保证节点不扎堆 */
function spherePoint(i: number, n: number, radius: number, flattenY = 1): THREE.Vector3 {
  if (n <= 1) return new THREE.Vector3(0, radius * 0.6, 0)
  const phi = Math.acos(1 - (2 * (i + 0.5)) / n)
  const theta = Math.PI * (1 + Math.sqrt(5)) * i
  return new THREE.Vector3(
    radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi) * flattenY,
    radius * Math.sin(phi) * Math.sin(theta),
  )
}

/** 用 canvas 生成文字贴图（中文标签） */
function makeLabel(text: string, color = '#ffffff', size = 44): THREE.Sprite {
  const pad = 12
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = `bold ${size}px "Microsoft YaHei","PingFang SC",sans-serif`
  ctx.font = font
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2
  canvas.width = Math.max(2, w)
  canvas.height = size + pad * 2
  const c2 = canvas.getContext('2d')!
  c2.font = font
  c2.textBaseline = 'middle'
  c2.fillStyle = 'rgba(12,18,32,0.72)'
  c2.fillRect(0, 0, canvas.width, canvas.height)
  c2.fillStyle = color
  c2.fillText(text, pad, canvas.height / 2)
  const tex = new THREE.CanvasTexture(canvas)
  tex.minFilter = THREE.LinearFilter
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  const sp = new THREE.Sprite(mat)
  const scale = 0.016
  sp.scale.set(canvas.width * scale, canvas.height * scale, 1)
  sp.renderOrder = 10
  return sp
}

export default function KnowledgeGraph3D({ courseName, chapters, kps, height = 460, onPick }: Props) {
  const { t } = useI18n()
  const mountRef = useRef<HTMLDivElement>(null)
  const [autoRotate, setAutoRotate] = useState(true)
  /** 知识点标签较密，默认只显示课程/章节标签 */
  const [showLabels, setShowLabels] = useState(false)
  const [hovered, setHovered] = useState<{ x: number; y: number; item: Item } | null>(null)
  const [picked, setPicked] = useState<Item | null>(null)
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer
    scene: THREE.Scene
    camera: THREE.PerspectiveCamera
    controls: OrbitControls
    raycaster: THREE.Raycaster
    meshes: THREE.Mesh[]
    labelMajor: THREE.Group
    labelMinor: THREE.Group
    disposables: Array<{ dispose: () => void }>
  } | null>(null)

  const items = useMemo<Item[]>(() => {
    const list: Item[] = []
    list.push({
      id: 'course',
      label: courseName,
      kind: 'course',
      pos: new THREE.Vector3(0, 0, 0),
      radius: 1.7,
      color: new THREE.Color('#ffb020'),
      extra: `${chapters.length} ${t('章')} · ${kps.length} ${t('个知识点')}`,
    })
    const chapterRadius = 9.5
    chapters.forEach((ch, ci) => {
      const hue = (ci * 47) % 360
      const base = new THREE.Color().setHSL(hue / 360, 0.62, 0.55)
      const cp = spherePoint(ci, chapters.length, chapterRadius, 0.62)
      list.push({
        id: `ch-${ch.id}`,
        label: ch.title,
        kind: 'chapter',
        pos: cp,
        radius: 1.0,
        color: base,
        chapterId: ch.id,
      })
      const own = kps.filter((k) => k.chapter_id === ch.id)
      const other = kps.filter((k) => k.chapter_id == null)
      const group = own.length ? own : []
      group.forEach((k, ki) => {
        const local = spherePoint(ki, group.length, 2.9 + (ki % 3) * 0.35, 0.9)
        const pos = cp.clone().add(local)
        const qc = k.questionCount || 0
        const mastered = k.master_level === '掌握'
        const col = base.clone().offsetHSL(0, mastered ? -0.1 : 0.05, mastered ? 0.12 : -0.05)
        list.push({
          id: `kp-${k.id}`,
          label: k.name,
          kind: 'kp',
          pos,
          radius: 0.3 + Math.min(qc, 24) / 24 * 0.4,
          color: col,
          extra: `${qc} ${t('题')}${k.master_level ? ` · ${k.master_level}` : ''}`,
          kpId: k.id,
          chapterId: ch.id,
        })
      })
      // 未分配章节的知识点挂在原点附近
      if (ci === 0) {
        other.forEach((k, oi) => {
          const pos = spherePoint(oi, other.length, 4.6, 0.8)
          list.push({
            id: `kp-${k.id}`,
            label: k.name,
            kind: 'kp',
            pos,
            radius: 0.32,
            color: new THREE.Color('#8c8c8c'),
            extra: `${k.questionCount || 0} ${t('题')} · ${t('未分配')}`,
            kpId: k.id,
          })
        })
      }
    })
    return list
  }, [courseName, chapters, kps, t])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    let width = mount.clientWidth || 800
    let heightPx = mount.clientHeight || 460

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, heightPx)
    renderer.setClearColor(0x0e1526, 0.92)
    mount.appendChild(renderer.domElement)
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.touchAction = 'none'

    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0x0e1526, 22, 48)

    const camera = new THREE.PerspectiveCamera(52, width / heightPx, 0.1, 400)
    camera.position.set(0, 10, 26)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.autoRotate = autoRotate
    controls.autoRotateSpeed = 0.7
    controls.minDistance = 6
    controls.maxDistance = 70

    scene.add(new THREE.AmbientLight(0xffffff, 0.75))
    const dir = new THREE.DirectionalLight(0xffffff, 0.85)
    dir.position.set(12, 18, 14)
    scene.add(dir)
    const dir2 = new THREE.DirectionalLight(0x88aaff, 0.35)
    dir2.position.set(-14, -8, -12)
    scene.add(dir2)

    const disposables: Array<{ dispose: () => void }> = []
    const meshes: THREE.Mesh[] = []
    /** 课程/章节标签（常显）与知识点标签（默认隐藏，由开关控制） */
    const labelMajor = new THREE.Group()
    const labelMinor = new THREE.Group()
    labelMinor.visible = showLabels
    scene.add(labelMajor, labelMinor)

    const nodeGroup = new THREE.Group()
    scene.add(nodeGroup)

    const sphereGeo = new THREE.SphereGeometry(1, 20, 16)
    disposables.push(sphereGeo)

    items.forEach((it) => {
      const mat = new THREE.MeshLambertMaterial({ color: it.color, emissive: it.color.clone().multiplyScalar(0.25) })
      disposables.push(mat)
      const mesh = new THREE.Mesh(sphereGeo, mat)
      mesh.position.copy(it.pos)
      mesh.scale.setScalar(it.radius)
      mesh.userData.item = it
      nodeGroup.add(mesh)
      meshes.push(mesh)

      const label = makeLabel(it.label.length > 14 ? `${it.label.slice(0, 13)}…` : it.label,
        it.kind === 'course' ? '#ffe0a3' : '#ffffff', it.kind === 'kp' ? 34 : 44)
      label.position.copy(it.pos).add(new THREE.Vector3(0, it.radius + 0.55, 0))
      label.userData.item = it
      ;(it.kind === 'kp' ? labelMinor : labelMajor).add(label)
      disposables.push({ dispose: () => (label.material as THREE.SpriteMaterial).map?.dispose() })
      disposables.push({ dispose: () => (label.material as THREE.SpriteMaterial).dispose() })
    })

    // 连线：课程→章节、章节→知识点
    const linePts: number[] = []
    const lineCols: number[] = []
    const tmp = new THREE.Color()
    items.forEach((it) => {
      let from: Item | undefined
      if (it.kind === 'chapter') from = items.find((x) => x.kind === 'course')
      else if (it.kind === 'kp' && it.chapterId != null)
        from = items.find((x) => x.kind === 'chapter' && x.chapterId === it.chapterId)
      if (!from) return
      linePts.push(from.pos.x, from.pos.y, from.pos.z, it.pos.x, it.pos.y, it.pos.z)
      tmp.copy(it.color)
      lineCols.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b)
    })
    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3))
    lineGeo.setAttribute('color', new THREE.Float32BufferAttribute(lineCols, 3))
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42 })
    const lines = new THREE.LineSegments(lineGeo, lineMat)
    scene.add(lines)
    disposables.push(lineGeo, lineMat)

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2(-2, -2)
    let hoverMesh: THREE.Mesh | null = null

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      setHovered((prev) => {
        raycaster.setFromCamera(pointer, camera)
        const hit = raycaster.intersectObjects(meshes, false)[0]
        const obj = (hit?.object as THREE.Mesh) || null
        if (obj !== hoverMesh) {
          hoverMesh = obj
          meshes.forEach((m) => m.scale.setScalar((m.userData.item as Item).radius))
          if (obj) obj.scale.setScalar((obj.userData.item as Item).radius * 1.45)
        }
        if (!obj) return null
        const it = obj.userData.item as Item
        return { x: e.clientX - rect.left, y: e.clientY - rect.top, item: it }
      })
    }
    const onPointerLeave = () => {
      pointer.set(-2, -2)
      hoverMesh = null
      meshes.forEach((m) => m.scale.setScalar((m.userData.item as Item).radius))
      setHovered(null)
    }
    const onClick = () => {
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObjects(meshes, false)[0]
      const obj = (hit?.object as THREE.Mesh) || null
      if (!obj) {
        setPicked(null)
        return
      }
      const it = obj.userData.item as Item
      setPicked(it)
      if (it.kind === 'kp' && it.kpId != null && onPick) {
        const kp = kps.find((k) => k.id === it.kpId)
        if (kp) onPick(kp)
      }
    }

    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.addEventListener('click', onClick)

    const ro = new ResizeObserver(() => {
      if (!mountRef.current) return
      width = mountRef.current.clientWidth || width
      heightPx = mountRef.current.clientHeight || heightPx
      renderer.setSize(width, heightPx)
      camera.aspect = width / heightPx
      camera.updateProjectionMatrix()
    })
    ro.observe(mount)

    threeRef.current = { renderer, scene, camera, controls, raycaster, meshes, labelMajor, labelMinor, disposables }

    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      controls.update()
      renderer.render(scene, camera)
    }
    tick()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave)
      renderer.domElement.removeEventListener('click', onClick)
      controls.dispose()
      disposables.forEach((d) => {
        try {
          d.dispose()
        } catch {
          /* ignore */
        }
      })
      scene.traverse((o) => {
        const any = o as any
        if (any.geometry) any.geometry.dispose?.()
        if (any.material) {
          const mats: Array<{ dispose?: () => void }> = Array.isArray(any.material)
            ? any.material
            : [any.material]
          mats.forEach((m: { dispose?: () => void }) => m.dispose?.())
        }
      })
      renderer.dispose()
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement)
      threeRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, onPick, kps])

  useEffect(() => {
    if (threeRef.current) threeRef.current.controls.autoRotate = autoRotate
  }, [autoRotate])

  useEffect(() => {
    if (threeRef.current) threeRef.current.labelMinor.visible = showLabels
  }, [showLabels])

  return (
    <div>
      <Space wrap size={12} style={{ marginBottom: 8 }}>
        <Space size={6}>
          <span style={{ fontSize: 12, color: '#999' }}>{t('自动旋转')}</span>
          <Switch size="small" checked={autoRotate} onChange={setAutoRotate} />
        </Space>
        <Space size={6}>
          <span style={{ fontSize: 12, color: '#999' }}>{t('显示知识点标签')}</span>
          <Switch size="small" checked={showLabels} onChange={setShowLabels} />
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('拖拽旋转 · 滚轮缩放 · 点击节点查看详情')}
        </Typography.Text>
      </Space>
      <div
        id="kg3d"
        ref={mountRef}
        style={{
          position: 'relative',
          width: '100%',
          height,
          borderRadius: 8,
          overflow: 'hidden',
          background: 'linear-gradient(160deg,#0e1526,#131c33)',
        }}
      >
        {hovered && (
          <div
            style={{
              position: 'absolute',
              left: hovered.x + 12,
              top: hovered.y + 12,
              pointerEvents: 'none',
              background: 'rgba(8,12,22,0.9)',
              color: '#fff',
              padding: '4px 8px',
              borderRadius: 4,
              fontSize: 12,
              maxWidth: 240,
              zIndex: 5,
            }}
          >
            <b>{hovered.item.label}</b>
            {hovered.item.extra && <div style={{ opacity: 0.75 }}>{hovered.item.extra}</div>}
          </div>
        )}
        {picked && (
          <div
            style={{
              position: 'absolute',
              left: 12,
              bottom: 12,
              background: 'rgba(8,12,22,0.86)',
              color: '#fff',
              padding: '8px 12px',
              borderRadius: 6,
              fontSize: 12,
              maxWidth: '70%',
              zIndex: 5,
            }}
          >
            <Space size={6} wrap>
              <Tag color={picked.kind === 'course' ? 'gold' : picked.kind === 'chapter' ? 'blue' : 'green'}>
                {picked.kind === 'course' ? t('课程') : picked.kind === 'chapter' ? t('章节') : t('知识点')}
              </Tag>
              <b>{picked.label}</b>
              {picked.extra && <span style={{ opacity: 0.8 }}>{picked.extra}</span>}
            </Space>
          </div>
        )}
      </div>
    </div>
  )
}
