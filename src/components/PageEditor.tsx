import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Crepe } from '@milkdown/crepe'
import { replaceAll } from '@milkdown/kit/utils'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/classic.css'
import { markdownSlash } from './markdownSlash'
import { OutlineRail } from './OutlineRail'
import { typoraMarks } from './typoraMarks'

type PageEditorProps = {
  initial: string
  placeholder?: string
  onMarkdown: (markdown: string) => void
}

export function PageEditor({ initial, placeholder, onMarkdown }: PageEditorProps) {
  return (
    <MilkdownProvider>
      <CrepeBody initial={initial} placeholder={placeholder} onMarkdown={onMarkdown} />
    </MilkdownProvider>
  )
}

function CrepeBody({ initial, placeholder, onMarkdown }: PageEditorProps) {
  const initialRef = useRef(initial)
  const notify = useRef(onMarkdown)
  const crepeRef = useRef<Crepe | null>(null)
  const sourceRef = useRef<HTMLTextAreaElement>(null)
  const [source, setSource] = useState(false)
  const [sourceText, setSourceText] = useState(initial)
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
    const crepe = new Crepe({
      root,
      defaultValue: initialRef.current,
      features: {
        [Crepe.Feature.ListItem]: false,
        [Crepe.Feature.ImageBlock]: false,
        [Crepe.Feature.Table]: false,
      },
      featureConfigs: {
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
      },
    })
    crepe.editor.use(typoraMarks)
    crepeRef.current = crepe
    crepe.on((api) => {
      api.markdownUpdated((_ctx, markdown, prev) => {
        if (markdown === prev) return
        notify.current(markdown)
      })
    })
    return crepe
  }, [])

  useEffect(() => {
    if (source) sourceRef.current?.focus()
  }, [source])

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

  const toggle = (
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
    <div ref={rememberHost} className={source ? 'typora-shell is-source' : 'typora-shell'}>
      <Milkdown />
      {source && (
        <textarea
          ref={sourceRef}
          className="typora-source"
          aria-label="Markdown 源码"
          spellCheck={false}
          value={sourceText}
          onChange={(event) => {
            setSourceText(event.target.value)
            notify.current(event.target.value)
          }}
        />
      )}
      {host ? createPortal(toggle, host) : toggle}
      {host ? createPortal(<OutlineRail root={host} source={source} />, host) : null}
    </div>
  )
}
