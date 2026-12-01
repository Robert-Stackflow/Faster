import { useId, useRef, useState } from 'react'
import { Divider, IconButton, MenuItem, Popover } from '@robert-stackflow/oneui'
import { Ellipsis } from 'lucide-react'
import type { ReactNode } from 'react'

export type QueueAction = { label: string; icon?: ReactNode; disabled?: boolean; danger?: boolean; action: () => void }
export function QueueMenu({
  label,
  items,
  disabled = false,
  icon = <Ellipsis size={17} />,
}: {
  label: string
  disabled?: boolean
  items: QueueAction[]
  icon?: ReactNode
}) {
  const [open, setOpen] = useState(false),
    anchor = useRef<HTMLButtonElement>(null),
    id = useId()
  const groups = [items.filter((i) => !i.danger), items.filter((i) => i.danger)].filter((group) => group.length)
  return (
    <>
      <IconButton
        ref={anchor}
        disabled={disabled}
        size="small"
        label={label}
        aria-controls={id}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {icon}
      </IconButton>
      <Popover
        id={id}
        open={open}
        anchor={anchor}
        className="queue-action-menu"
        width={198}
        align="end"
        autoFocus
        offset={5}
        label={label}
        role="menu"
        onClose={() => setOpen(false)}
        onKeyDown={(e) => {
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)'),
          )
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          if (e.key === 'Escape') {
            setOpen(false)
            anchor.current?.focus()
            return
          }
          if (e.key === 'Tab') {
            setOpen(false)
            return
          }
          const next = {
            Home: 0,
            End: buttons.length - 1,
            ArrowDown: (index + 1) % buttons.length,
            ArrowUp: (index - 1 + buttons.length) % buttons.length,
          }[e.key]
          if (next !== undefined) {
            e.preventDefault()
            buttons[next]?.focus()
          }
        }}
      >
        {groups.map((group, index) => (
          <div key={index}>
            {index > 0 && <Divider inset={6} spacing={4} />}
            {group.map((item) => (
              <MenuItem
                key={item.label}
                label={item.label}
                role="menuitem"
                icon={item.icon}
                reserveIcon={items.some((x) => !!x.icon)}
                tone={item.danger ? 'danger' : 'default'}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  anchor.current?.focus()
                  item.action()
                }}
              />
            ))}
          </div>
        ))}
      </Popover>
    </>
  )
}
