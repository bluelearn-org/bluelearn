import {
  createElement,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Minus,
  X,
  Check,
  Search,
  Bookmark,
  BookOpen,
  Map,
  Route,
  List,
  PenLine,
  User,
  Clock,
  Menu,
  Compass,
  Folder,
  Move,
  Trash2,
  Download,
  Eye,
  Bell,
  Settings,
  Share2,
  RotateCcw,
  Maximize2,
  Focus,
  Grid2X2,
  Link,
  Unlink,
  GripVertical,
  ChevronLeft,
  Copy,
  Filter,
  House,
  Users,
  Sun,
  NotebookPen,
  PanelLeft,
  MessagesSquare,
  CornerDownLeft,
  CircleHelp,
} from "lucide";

const symbols = {
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Minus,
  X,
  Check,
  Search,
  Bookmark,
  BookOpen,
  Map,
  Route,
  List,
  PenLine,
  User,
  Clock,
  Menu,
  Compass,
  Folder,
  Move,
  Trash2,
  Download,
  Eye,
  Bell,
  Settings,
  Share2,
  RotateCcw,
  Maximize2,
  Focus,
  Grid2X2,
  Link,
  Unlink,
  GripVertical,
  ChevronLeft,
  Copy,
  Filter,
  House,
  Users,
  Sun,
  NotebookPen,
  PanelLeft,
  MessagesSquare,
  CornerDownLeft,
  CircleHelp,
};
const icons = Object.create(null);
export function icon(name) {
  if (icons[name]) return icons[name];

  const key = name
    .replace(/(^|-|(?<=\d))([a-z])/g, (_, prefix, letter) =>
      letter.toUpperCase(),
    )
    .replaceAll("-", "");
  const svg = createElement(symbols[key]);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", 18);
  svg.setAttribute("height", 18);
  svg.setAttribute("stroke-width", 1.7);
  icons[name] = svg.outerHTML;

  return icons[name];
}

const entities = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => entities[c]);
}

export function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function forward(text) {
  return `<span class="bp-forward">${esc(text)}</span>`;
}

export function href(page, id = "", params = {}) {
  const search = new URLSearchParams();

  if (id) search.set("id", id);

  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== "") search.set(key, value);
  }

  const path = page === "home" ? "/" : `/${page}/`;
  return search.size ? `${path}?${search}` : path;
}
