import {
  ArrowLeftRight, ArrowRight, Bell, BellOff, BookOpen, ChevronRight, Download, File, FileText, Hash, Image, Inbox, Library, Lock, Menu,
  MessageCircle, Moon, Music, Package, Paperclip, Pencil, Plus, Radio, SmilePlus, Sun, Trash2, Film, Users, Waves, X, Dices, PartyPopper,
} from 'lucide';

const ICONS = {
  swap: ArrowLeftRight, arrow: ArrowRight, chevron: ChevronRight, users: Users, bell: Bell, mute: BellOff, pdf: BookOpen, download: Download, text: File, doc: FileText, markdown: FileText,
  hash: Hash, image: Image, inbox: Inbox, shelf: Library, lock: Lock, menu: Menu, thread: MessageCircle, moon: Moon, audio: Music, other: Package,
  clip: Paperclip, edit: Pencil, plus: Plus, live: Radio, react: SmilePlus, sun: Sun, trash: Trash2, video: Film, flow: Waves, close: X, dice: Dices, party: PartyPopper,
};

export const Icon = ({ name, size = 18 }) => (
  <svg class="i" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {ICONS[name].map(([Tag, attrs], i) => <Tag key={i} {...attrs} />)}
  </svg>
);
