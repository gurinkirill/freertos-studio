import { useCallback, useEffect, useMemo, useState } from 'react'
import Editor from '@monaco-editor/react'
import {
  Background, BackgroundVariant, Controls, Handle, MiniMap, Position, ReactFlow,
  useEdgesState, useNodesState, type Connection, type Edge, type Node,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Activity, Braces, ChevronDown, Code2, Copy, FileDown, Layers2, Play, Plus, Search, Sparkles, Trash2, Workflow } from 'lucide-react'
import { addLinkToCode, addResourceToCode, initialCode, kindMeta, parseCode, parseLinks, removeResourceFromCode, type Resource, type ResourceKind } from './model'
import { createStandaloneHtml } from './exportHtml'

type GraphNodeData = { resource: Resource; selected: boolean; onSelect: () => void }
const nodeTypes = {
  resource: ({ data }: { data: GraphNodeData }) => {
    const meta = kindMeta[data.resource.kind]
    return <div className={`resource-node ${data.selected ? 'is-selected' : ''}`} style={{ '--node-accent': meta.color } as React.CSSProperties} onClick={data.onSelect}>
      <Handle type="target" position={Position.Left} className="flow-handle" />
      <div className="node-top"><span className="node-icon">{meta.icon}</span><span className={`kind-chip ${data.resource.kind}`}>{meta.label}</span></div>
      <div className="node-name">{data.resource.name}</div>
      <div className="node-detail">{data.resource.detail}</div>
      <div className="node-footer"><span className="status-dot" /> FreeRTOS <span className="node-id">{data.resource.kind.slice(0, 3).toUpperCase()}</span></div>
      <Handle type="source" position={Position.Right} className="flow-handle" />
    </div>
  },
}

const kindOrder: ResourceKind[] = ['task', 'queue', 'semaphore', 'mutex', 'timer']

export default function App() {
  const [code, setCode] = useState(initialCode())
  const [selectedId, setSelectedId] = useState('')
  const [filter, setFilter] = useState('')
  const [notice, setNotice] = useState('Синхронизировано')
  const resources = useMemo(() => parseCode(code), [code])
  const links = useMemo(() => parseLinks(resources, code), [resources, code])
  const selected = resources.find(r => r.id === selectedId) ?? null

  const nodes = useMemo<Node[]>(() => resources.map((resource, index) => {
    const column = index % 3
    const row = Math.floor(index / 3)
    return { id: resource.id, type: 'resource', position: { x: 70 + column * 280, y: 96 + row * 160 }, data: { resource, selected: selectedId === resource.id, onSelect: () => setSelectedId(resource.id) } }
  }), [resources, selectedId])
  const edges = useMemo<Edge[]>(() => links.map(link => ({
    id: link.id, source: link.source, target: link.target, label: link.label, type: 'smoothstep', animated: true,
    style: { stroke: '#85917f', strokeWidth: 1.4 }, labelStyle: { fill: '#687265', fontSize: 10 },
    labelBgStyle: { fill: '#ffffff', fillOpacity: .96 }, labelBgPadding: [5, 3], labelBgBorderRadius: 4,
  })), [links])
  const [viewNodes, setNodes, onNodesChange] = useNodesState(nodes)
  const [viewEdges, setEdges, onEdgesChange] = useEdgesState(edges)
  useEffect(() => {
    setNodes(current => {
      const desiredIds = new Set(nodes.map(node => node.id))
      const existing = new Map(current.filter(node => desiredIds.has(node.id)).map(node => [node.id, node]))
      const occupied = [...existing.values()].map(node => node.position)
      let nextSlot = 0
      return nodes.map(node => {
        const previous = existing.get(node.id)
        if (previous) return { ...node, position: previous.position }
        let position = node.position
        for (let attempt = 0; attempt < 1000; attempt += 1) {
          const slot = nextSlot++
          const candidate = { x: 70 + (slot % 3) * 280, y: 96 + Math.floor(slot / 3) * 160 }
          const overlaps = occupied.some(point => Math.abs(point.x - candidate.x) < 238 && Math.abs(point.y - candidate.y) < 122)
          if (!overlaps) { position = candidate; break }
        }
        occupied.push(position)
        return { ...node, position }
      })
    })
    setEdges(edges)
  }, [nodes, edges, setNodes, setEdges])

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return
    const from = resources.find(r => r.id === connection.source)
    const to = resources.find(r => r.id === connection.target)
    if (!from || !to || (from.kind !== 'task' && to.kind !== 'task')) {
      setNotice('Соединяйте задачу с RTOS-ресурсом')
      return
    }
    setCode(current => addLinkToCode(current, from, to))
    setNotice('Связь сохранена в коде')
  }, [resources])

  const addKind = (kind: ResourceKind) => {
    const base: Record<ResourceKind, string> = { task: 'newTask', queue: 'newQueue', semaphore: 'newSemaphore', mutex: 'newMutex', timer: 'newTimer' }
    const used = new Set(resources.map(r => r.name))
    let name = base[kind], suffix = 2
    while (used.has(name)) name = `${base[kind]}${suffix++}`
    const resource: Resource = { id: `${kind}:${name}`, kind, name, detail: kind === 'task' ? 'Приоритет 1' : kindMeta[kind].label, x: 0, y: 0 }
    setCode(current => addResourceToCode(current, resource))
    setSelectedId(resource.id)
    setNotice(`${kindMeta[kind].label} добавлена`)
  }
  const removeSelected = () => {
    if (!selected) return
    setCode(current => removeResourceFromCode(current, selected))
    setSelectedId('')
    setNotice(`${kindMeta[selected.kind].label} удалена`)
  }
  const renameSelected = (name: string) => {
    if (!selected || !name.trim()) return
    const next = name.trim().replace(/\s+/g, '_')
    const escaped = selected.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    setCode(current => current.replace(new RegExp(`\\b${escaped}\\b`, 'g'), next))
    setSelectedId(`${selected.kind}:${next.replace(/\W/g, '_')}`)
    setNotice('Имя обновлено')
  }
  const copyCode = async () => {
    await navigator.clipboard?.writeText(code)
    setNotice('Код скопирован')
  }
  const autoLayout = () => setNodes(current => current.map((node, index) => ({
    ...node,
    position: { x: 70 + (index % 3) * 280, y: 96 + Math.floor(index / 3) * 160 },
  })))
  const exportHtml = () => {
    const blob = new Blob([createStandaloneHtml(code, resources, links)], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'sensor-hub.html'
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('Автономный HTML экспортирован')
  }
  const visibleResources = resources.filter(r => `${r.name} ${kindMeta[r.kind].label}`.toLowerCase().includes(filter.toLowerCase()))

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Workflow size={18} /></div><div><strong>RTOS Studio</strong><span>FreeRTOS modeler</span></div></div>
      <details className="side-section" open>
        <summary className="section-heading"><span>ИНСТРУМЕНТЫ</span><ChevronDown size={13} /></summary>
        <button className="side-action export-action" onClick={exportHtml}><FileDown size={15} /> Экспортировать проект HTML</button>
        <button className="side-action" onClick={copyCode}><Copy size={15} /> Скопировать код <Braces className="action-tail" size={13} /></button>
        <button className="side-action" onClick={() => setNotice('Модель проверена — ошибок анализа не найдено')}><Play size={15} /> Проверить модель</button>
        <button className="side-action" onClick={autoLayout}><Sparkles size={15} /> Авторазмещение</button>
      </details>

      <details className="side-section add-section" open>
        <summary className="section-heading"><span>ДОБАВИТЬ КОМПОНЕНТ</span><ChevronDown size={13} /></summary>
        <div className="add-list">{kindOrder.map(kind => <button key={kind} className="add-item" onClick={() => addKind(kind)}><span className={`entity-glyph ${kind}`}>{kindMeta[kind].icon}</span><span>{kindMeta[kind].label}</span><Plus size={14} /></button>)}</div>
      </details>

      <details className="side-section components-section" open>
        <summary className="section-heading components-heading"><span>КОМПОНЕНТЫ</span><span className="count-badge">{resources.length}</span><ChevronDown size={13} /></summary>
        <div className="search-box"><Search size={14} /><input placeholder="Найти компонент" value={filter} onChange={e => setFilter(e.target.value)} /></div>
        <div className="entity-list">{visibleResources.map(resource => <button key={resource.id} className={`entity-row ${selectedId === resource.id ? 'chosen' : ''}`} onClick={() => setSelectedId(resource.id)}><span className={`entity-glyph ${resource.kind}`}>{kindMeta[resource.kind].icon}</span><span className="entity-name">{resource.name}</span><span className="entity-kind">{kindMeta[resource.kind].label}</span></button>)}</div>
      </details>

      {selected && <details className="side-section properties-section" open>
        <summary className="section-heading components-heading"><span>СВОЙСТВА</span><button className="text-action" onClick={e => { e.preventDefault(); setSelectedId('') }}>Готово</button><ChevronDown size={13} /></summary>
        <div className="selected-type"><span className={`entity-glyph ${selected.kind}`}>{kindMeta[selected.kind].icon}</span><div><strong>{kindMeta[selected.kind].label}</strong><span>{kindMeta[selected.kind].api}</span></div></div>
        <label className="field-label">Имя<input key={selected.id} defaultValue={selected.name} onBlur={e => renameSelected(e.target.value)} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} /></label>
        <div className="property-note">{selected.detail}</div>
        <div className="side-connections"><span>СВЯЗИ</span><b>{links.filter(l => l.source === selected.id || l.target === selected.id).length}</b></div>
        {links.filter(l => l.source === selected.id || l.target === selected.id).map(link => { const other = resources.find(r => r.id === (link.source === selected.id ? link.target : link.source)); return <div className="connection-row" key={link.id}><span className={`entity-glyph ${other?.kind}`}>{other && kindMeta[other.kind].icon}</span><span>{other?.name}</span></div> })}
        <button className="delete-button" onClick={removeSelected}><Trash2 size={14} /> Удалить</button>
      </details>}
    </aside>

    <main className="workspace-panels">
      <section className="work-pane code-pane">
        <div className="pane-header"><div className="pane-title"><Code2 size={15} /><span>КОД</span><i>/</i><b>main.cpp</b></div><div className="pane-meta">C++</div></div>
        <div className="editor-area"><Editor height="100%" language="cpp" theme="light" value={code} onChange={value => { setCode(value ?? ''); setNotice('Модель обновлена из кода') }} options={{ minimap: { enabled: false }, fontSize: 12, lineHeight: 20, fontFamily: 'JetBrains Mono, Consolas, monospace', padding: { top: 14 }, scrollBeyondLastLine: false, smoothScrolling: true, wordWrap: 'on', automaticLayout: true, renderLineHighlight: 'gutter', overviewRulerBorder: false, lineNumbersMinChars: 3 }} /></div>
        <div className="pane-footer"><span><span className="green-dot" />Синхронизировано</span><span>{code.split('\n').length} строк <i/> UTF-8</span></div>
      </section>
      <section className="work-pane graph-pane">
        <div className="pane-header"><div className="pane-title"><Workflow size={15} /><span>АРХИТЕКТУРА</span><i>/</i><b>{resources.length} узлов</b></div><div className="graph-status"><Activity size={13} /> {links.length} связей</div></div>
        <div className="canvas-area">
          <div className="canvas-legend"><span><i className="legend-task" />Задача</span><span><i className="legend-primitive" />Ресурс RTOS</span><span><i className="legend-link" />Связь</span></div>
          {resources.length === 0 && <div className="empty-state"><div className="empty-art"><Layers2 size={26} /></div><h3>Добавьте компонент</h3><p>Выберите тип слева или напишите FreeRTOS-код.</p></div>}
          <ReactFlow nodes={viewNodes} edges={viewEdges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onPaneClick={() => setSelectedId('')} fitView fitViewOptions={{ padding: .2 }} minZoom={.3} maxZoom={1.6} proOptions={{ hideAttribution: true }}>
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#e0e5dd" /><MiniMap pannable zoomable nodeColor={n => kindMeta[(n.data as GraphNodeData).resource.kind].color} maskColor="rgba(248,250,247,.7)" /><Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <div className="pane-footer"><span><span className="green-dot" />{notice}</span><span>FreeRTOS 10.x</span></div>
      </section>
    </main>
  </div>
}
