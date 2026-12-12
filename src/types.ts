export interface User {
  id: string;
  user_code: string;
  email: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  auth_provider: string;
  created_at: string;
  last_seen_at?: string | null;
  isOnline?: boolean;
}

export type PaperStyle = 'dotted' | 'lined' | 'grid' | 'blank';

export interface PendingInvite {
  id: string;
  invite_code: string;
  invitee_email?: string | null;
  created_at: string;
}

export interface Participant {
  id: string;
  name: string;
  avatar_color: string;
  avatar_url?: string | null;
  user_code: string;
  cursor?: { x: number; y: number } | null;
  activity?: string;
}

export interface Notebook {
  id: string;
  title: string;
  cover_color: string;
  paper_style: PaperStyle;
  owner_id: string;
  collaborator_id?: string | null;
  created_at: string;
  updated_at: string;
  last_opened_owner_at?: string | null;
  last_opened_collab_at?: string | null;
  myLastOpened?: string | null;
  owner?: User | null;
  collaborator?: User | null;
  elementCount?: number;
  pendingInvite?: PendingInvite | null;
  activeParticipants?: Participant[];
}

export type ElementType =
  | 'stroke'
  | 'highlighter'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'line'
  | 'arrow'
  | 'text'
  | 'sticky'
  | 'image';

export type ToolType =
  | 'select'
  | 'hand'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'line'
  | 'arrow'
  | 'sticky'
  | 'text'
  | 'image';

export interface Point {
  x: number;
  y: number;
}

export interface CanvasElementData {
  points?: Point[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  color: string;
  fillColor?: string;
  strokeWidth: number;
  opacity?: number;
  text?: string;
  fontSize?: number;
  stickyColor?: string;
  src?: string;
}

export interface CanvasElement {
  id: string;
  notebook_id: string;
  type: ElementType;
  data: CanvasElementData;
  z_index: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ReceivedInvitation {
  id: string;
  notebook_id: string;
  inviter_id: string;
  invite_code: string;
  invitee_email?: string | null;
  status: string;
  created_at: string;
  notebook_title: string;
  cover_color: string;
  inviter_name: string;
  inviter_avatar_color?: string;
  inviter_avatar_url?: string | null;
}

export const NOTEBOOK_COVER_COLORS = [
  { name: 'Terracotta', value: '#E07A5F' },
  { name: 'Sage', value: '#81B29A' },
  { name: 'Slate Blue', value: '#3D5A80' },
  { name: 'Warm Sand', value: '#D4A373' },
  { name: 'Dusty Plum', value: '#9A8C98' },
  { name: 'Forest', value: '#52796F' },
  { name: 'Rosewood', value: '#C97B84' },
  { name: 'Charcoal', value: '#3A3A38' },
];

export const STICKY_COLORS = [
  '#FEF3C7', // Warm Butter
  '#DCFCE7', // Mint
  '#DBEAFE', // Sky
  '#FCE7F3', // Blush
  '#F3E8FF', // Lavender
];

export const PEN_COLORS = [
  '#1C1917', // Ink Black
  '#57534E', // Stone Gray
  '#E07A5F', // Terracotta
  '#2563EB', // Cobalt
  '#16A34A', // Emerald
  '#D97706', // Amber
  '#9333EA', // Violet
  '#DC2626', // Crimson
];
