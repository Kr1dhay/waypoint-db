// Shared className builder for ActivityBar/RightActivityBar's icon buttons —
// was duplicated verbatim in both files.
export function activityIconClass(active: boolean): string {
  return `group w-9 h-9 rounded-md grid place-items-center cursor-pointer relative hover:text-text hover:bg-surface
     ${active ? 'text-text act-active' : 'text-text-faint'}`;
}
