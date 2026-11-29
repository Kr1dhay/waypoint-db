// Icons, backed by lucide-react. Callers keep using the same names/props
// (className, style) they used with the old hand-drawn SVGs — only the
// rendering underneath changed.
import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Search,
  Database,
  History,
  MessagesSquare,
  Settings,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Table,
  Network,
  Eye,
  EyeOff,
  File,
  X,
  Plus,
  Minus,
  Play,
  Lock,
  Download,
  Upload,
  Bot,
  Check,
  Send,
  Zap,
  PanelLeft,
  PanelBottom,
  PanelRight,
  Filter,
  ArrowUp,
  ArrowDown,
  Trash2,
  Copy,
  Image,
  TableProperties,
  Pencil,
  Unplug,
  Save,
  NotebookText,
  Square,
  Sparkles,
  Notebook,
  Hash,
  Wrench,
  ShieldCheck,
  ChartColumn,
  ChevronsUpDown,
  Sun,
  Moon,
  Monitor,
  KeyRound,
  ShieldAlert,
  ExternalLink,
  LoaderCircle,
  Info,
  TriangleAlert,
  CircleCheck,
  WandSparkles,
  GripVertical,
  RotateCcw,
  CirclePause,
  CopyPlus,
  Lock as LockKeyhole,
  Palette,
  Terminal,
  ArrowLeftRight,
} from 'lucide-react';

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

const icon = (Lucide: LucideIcon) => (p: IconProps) => (
  <Lucide className={p.className ?? 'ico'} style={p.style} />
);

export const SearchIcon = icon(Search);
export const DatabaseIcon = icon(Database);
export const HistoryIcon = icon(History);
// Chat-list signifier (AgentPanel's chat switcher) — deliberately not
// HistoryIcon, which ActivityBar already uses for query history; a stacked
// speech-bubbles glyph reads as "conversations" the way Claude/ChatGPT's own
// chat-list affordances do, instead of the clock-with-arrow HistoryIcon that
// read as "refresh/redo" to users.
export const ChatsIcon = icon(MessagesSquare);
export const SettingsIcon = icon(Settings);
export const RefreshIcon = icon(RefreshCw);
export const ChevronDownIcon = icon(ChevronDown);
export const ChevronRightIcon = icon(ChevronRight);
export const TableIcon = icon(Table);
export const ErdIcon = icon(Network);
export const ViewIcon = icon(Eye);
export const EyeIcon = icon(Eye);
export const EyeOffIcon = icon(EyeOff);
export const FileIcon = icon(File);
export const CloseIcon = icon(X);
export const PlusIcon = icon(Plus);
export const PlayIcon = icon(Play);
export const MinusIcon = icon(Minus);
export const LockIcon = icon(Lock);
export const ExportIcon = icon(Download);
export const InsertIcon = icon(Upload);
export const SparkleIcon = icon(Bot);
export const CheckIcon = icon(Check);
export const SendIcon = icon(Send);
export const LightningIcon = icon(Zap);
export const PanelLeftIcon = icon(PanelLeft);
export const PanelBottomIcon = icon(PanelBottom);
export const PanelRightIcon = icon(PanelRight);
export const FilterIcon = icon(Filter);
export const SortAscIcon = icon(ArrowUp);
export const SortDescIcon = icon(ArrowDown);
export const TrashIcon = icon(Trash2);
export const CopyIcon = icon(Copy);
export const ImageIcon = icon(Image);
export const TableViewIcon = icon(TableProperties);
export const EditIcon = icon(Pencil);
export const DisconnectIcon = icon(Unplug);
export const SaveIcon = icon(Save);
export const NotebookIcon = icon(NotebookText);
export const StopIcon = icon(Square);

// Agent mode. Note SparkleIcon above is already taken (it maps to Bot, used
// by RightActivityBar for the normal-mode AI panel) — the mode switch needs
// its own mark so the two aren't confused in the rail.
export const AgentModeIcon = icon(Sparkles);
export const ScriptbookIcon = icon(Notebook);
export const BindingIcon = icon(Hash);
export const ToolCellIcon = icon(Wrench);
export const VerifiedIcon = icon(ShieldCheck);
export const ChartCellIcon = icon(ChartColumn);
export const ModelPickerIcon = icon(ChevronsUpDown);
export const SunIcon = icon(Sun);
export const MoonIcon = icon(Moon);
export const SystemThemeIcon = icon(Monitor);
export const KeyIcon = icon(KeyRound);
export const PrivacyIcon = icon(LockKeyhole);
export const ShieldAlertIcon = icon(ShieldAlert);
export const ExternalLinkIcon = icon(ExternalLink);
export const SpinnerIcon = icon(LoaderCircle);
export const InfoIcon = icon(Info);
export const WarningIcon = icon(TriangleAlert);
export const SuccessIcon = icon(CircleCheck);
export const FormatIcon = icon(WandSparkles);
export const DragHandleIcon = icon(GripVertical);
export const RestartIcon = icon(RotateCcw);
export const InterruptIcon = icon(CirclePause);
export const DuplicateIcon = icon(CopyPlus);
export const AppearanceIcon = icon(Palette);
export const TerminalIcon = icon(Terminal);
export const TransferIcon = icon(ArrowLeftRight);

// The two book kinds, aliased rather than newly imported: a safety book's
// whole story is the shield (fixed vocabulary, nothing executes), and a
// python book's is the terminal (real code, run by the user). Named for the
// concept so the picker reads clearly and the glyph can change here alone.
export const SafetyBookIcon = icon(ShieldCheck);
export const PythonBookIcon = icon(Terminal);
