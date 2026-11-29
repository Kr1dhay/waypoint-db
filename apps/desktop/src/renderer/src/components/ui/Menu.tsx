// Dropdown menu (Radix): keyboard navigation, typeahead, focus return.
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import type { ReactElement, ReactNode } from 'react';

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export interface MenuSection {
  label?: string;
  items: MenuItem[];
}

export function Menu({
  trigger,
  sections,
  align = 'start',
  side = 'bottom',
}: {
  trigger: ReactElement;
  sections: MenuSection[];
  align?: 'start' | 'end' | 'center';
  side?: 'top' | 'bottom';
}) {
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          className="z-[60] min-w-[200px] rounded-lg border border-border bg-bg-elevated p-1 shadow-[var(--shadow-popover)] animate-[popover-in_100ms_ease-out]"
        >
          {sections.map((section, i) => (
            <div key={i}>
              {i > 0 && <Dropdown.Separator className="my-1 h-px bg-border-sub" />}
              {section.label && <Dropdown.Label className="px-2 pt-1.5 pb-1 text-2xs font-medium text-text-faint">{section.label}</Dropdown.Label>}
              {section.items.map((item, j) => (
                <Dropdown.Item
                  key={j}
                  disabled={item.disabled}
                  onSelect={item.onSelect}
                  className={`flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none
                    data-[highlighted]:bg-surface-hi data-[disabled]:pointer-events-none data-[disabled]:opacity-40
                    ${item.danger ? 'text-err' : 'text-text'}`}
                >
                  {item.icon && <span className="text-text-faint">{item.icon}</span>}
                  <span className="flex-1">{item.label}</span>
                  {item.hint && <span className="text-2xs text-text-faint">{item.hint}</span>}
                </Dropdown.Item>
              ))}
            </div>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
