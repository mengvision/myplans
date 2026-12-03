import { useEffect, useRef } from 'react'
import { Crepe } from '@milkdown/crepe'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/classic.css'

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
  useEffect(() => {
    notify.current = onMarkdown
  }, [onMarkdown])

  useEditor((root) => {
    const crepe = new Crepe({
      root,
      defaultValue: initialRef.current,
      featureConfigs: {
        [Crepe.Feature.Placeholder]: {
          text: placeholder ?? '输入 / 插入标题、列表或表格',
        },
      },
    })
    crepe.on((api) => {
      api.markdownUpdated((_ctx, markdown, prev) => {
        if (markdown === prev) return
        notify.current(markdown)
      })
    })
    return crepe
  }, [])

  return <Milkdown />
}
