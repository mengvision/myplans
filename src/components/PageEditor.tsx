import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Crepe } from '@milkdown/crepe'
import { replaceAll } from '@milkdown/kit/utils'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/classic.css'
import '../codeBlock.css'
import { codeMirrorTheme, useCodeStyle } from '../codeStyle'
import { captureClipboard, pastedText } from '../pasteSource'
import { markdownSlash } from './markdownSlash'
import { OutlineRail } from './OutlineRail'
import { typoraMarks } from './typoraMarks'

type PageEditorProps = {
  initial: string
  placeholder?: string
  onMarkdown?: (markdown: string) => void
  readOnly?: boolean
}

export function PageEditor({ initial, placeholder, onMarkdown, readOnly = false }: PageEditorProps) {
  const style = useCodeStyle()
  return (
    <MilkdownProvider key={style}>
      <CrepeBody style={style} initial={initial} placeholder={placeholder} onMarkdown={onMarkdown} readOnly={readOnly} />
    </MilkdownProvider>
  )
}

function CrepeBody({ style, initial, placeholder, onMarkdown, readOnly = false }: PageEditorProps & { style: ReturnType<typeof useCodeStyle> }) {
  const initialRef = useRef(initial)
  const notify = useRef(onMarkdown)
  const crepeRef = useRef<Crepe | null>(null)
  const sourceRef = useRef<HTMLTextAreaElement>(null)
  const [source, setSource] = useState(false)
  const [sourceText, setSourceText] = useState(initial)
  const textRef = useRef(initial)
  const placeCaret = useRef<number | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)

  useEffect(() => {
    notify.current = onMarkdown
  }, [onMarkdown])

  function rememberHost(node: HTMLDivElement | null) {
    const page = node?.closest('article.page')
    if (!(page instanceof HTMLElement)) return
    setHost((current) => (current === page ? current : page))
  }

  useEditor((root) => {
    const locked = readOnly
    const crepe = new Crepe({
      root,
      defaultValue: initialRef.current,
      features: {
        [Crepe.Feature.ListItem]: false,
        [Crepe.Feature.ImageBlock]: false,
        [Crepe.Feature.Table]: false,
        ...(locked
          ? {
              [Crepe.Feature.BlockEdit]: false,
              [Crepe.Feature.Placeholder]: false,
              [Crepe.Feature.Toolbar]: false,
              [Crepe.Feature.LinkTooltip]: false,
            }
          : {}),
      },
      featureConfigs: {
        [Crepe.Feature.CodeMirror]: { theme: codeMirrorTheme(style) },
        ...(locked
          ? {}
          : {
              [Crepe.Feature.Placeholder]: {
                text: placeholder ?? '输入 / 补上 Markdown 符号',
              },
              [Crepe.Feature.BlockEdit]: {
                textGroup: null,
                listGroup: null,
                advancedGroup: null,
                blockHandle: { shouldShow: () => false },
                buildMenu: markdownSlash,
              },
            }),
      },
    })
    crepe.editor.use(typoraMarks)
    if (locked) crepe.setReadonly(true)
    crepeRef.current = crepe
    if (!locked) {
      crepe.on((api) => {
        api.markdownUpdated((_ctx, markdown, prev) => {
          if (markdown === prev) return
          notify.current?.(markdown)
        })
      })
    }
    return crepe
  }, [])

  useEffect(() => {
    textRef.current = sourceText
  }, [sourceText])

  useEffect(() => {
    if (source) sourceRef.current?.focus()
  }, [source])

  useEffect(() => {
    const node = sourceRef.current
    const pos = placeCaret.current
    if (!source || !node || pos == null) return
    placeCaret.current = null
    node.focus()
    node.selectionStart = node.selectionEnd = pos
  }, [source, sourceText])

  function acceptTransfer(data: DataTransfer, start: number, end: number) {
    const base = textRef.current
    const captured = captureClipboard(data)
    void pastedText(captured).then((text) => {
      if (!text) return
      const current = textRef.current
      const same = current === base
      const node = sourceRef.current
      const at = same ? start : (node?.selectionStart ?? current.length)
      const to = same ? end : (node?.selectionEnd ?? at)
      const next = `${current.slice(0, at)}${text}${current.slice(to)}`
      textRef.current = next
      placeCaret.current = at + text.length
      setSourceText(next)
      notify.current?.(next)
    })
  }

  function showSource() {
    const crepe = crepeRef.current
    if (!crepe) return
    try {
      setSourceText(crepe.getMarkdown())
      setSource(true)
    } catch {
      return
    }
  }

  function showPreview() {
    const crepe = crepeRef.current
    if (!crepe) return
    const text = sourceRef.current?.value ?? sourceText
    try {
      crepe.editor.action(replaceAll(text))
    } catch {
      return
    }
    setSource(false)
  }

  const toggle = readOnly ? null : (
    <button
      type="button"
      className={source ? 'source-toggle on' : 'source-toggle'}
      aria-pressed={source}
      aria-label={source ? '回到预览' : '源码'}
      title={source ? '回到预览' : '源码'}
      onClick={source ? showPreview : showSource}
    >
      源码
    </button>
  )

  return (
    <div
      ref={rememberHost}
      className={source ? 'typora-shell is-source' : readOnly ? 'typora-shell is-readonly' : 'typora-shell'}
      onClick={(event) => {
        const link = event.target instanceof Element ? event.target.closest('a') : null
        if (!(link instanceof HTMLAnchorElement) || !link.pathname.startsWith('/media/')) return
        event.preventDefault()
        window.open(link.href, '_blank', 'noopener')
      }}
    >
      <Milkdown />
      {source && (
        <textarea
          ref={sourceRef}
          className="typora-source"
          aria-label="Markdown 源码"
          spellCheck={false}
          value={sourceText}
          onChange={(event) => {
            textRef.current = event.target.value
            setSourceText(event.target.value)
            notify.current?.(event.target.value)
          }}
          onDragOver={(event) => {
            if (![...event.dataTransfer.types].includes('Files')) return
            event.preventDefault()
          }}
          onDrop={(event) => {
            if (event.dataTransfer.files.length === 0 && !event.dataTransfer.types.includes('text/uri-list')) return
            event.preventDefault()
            const node = event.currentTarget
            acceptTransfer(event.dataTransfer, node.selectionStart ?? textRef.current.length, node.selectionEnd ?? node.selectionStart ?? textRef.current.length)
          }}
          onPaste={(event) => {
            event.preventDefault()
            const node = event.currentTarget
            const start = node.selectionStart ?? textRef.current.length
            const end = node.selectionEnd ?? start
            acceptTransfer(event.clipboardData, start, end)
          }}
        />
      )}
      {toggle ? (host ? createPortal(toggle, host) : toggle) : null}
      {host ? createPortal(<OutlineRail root={host} source={source} />, host) : null}
    </div>
  )
}
