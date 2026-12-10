// Stable per-account colors: blue, red, purple, yellow, green, pink, orange.
// Dark shades keep white initials readable, including yellow and orange.
export const MEMBER_AVATAR_COLORS = Object.freeze(['#2563eb','#c53030','#7c3aed','#966500','#15803d','#be185d','#c2410c']);

export function memberAvatarColor(user = {}) {
  const id=Number(user?.user_id || user?.id);
  if(Number.isSafeInteger(id)&&id>0)return MEMBER_AVATAR_COLORS[(id-1)%MEMBER_AVATAR_COLORS.length];
  const name=String(user?.username||user?.display_name||user?.name||'');
  let hash=0;for(const char of name)hash=(hash*31+char.codePointAt(0))>>>0;
  return MEMBER_AVATAR_COLORS[hash%MEMBER_AVATAR_COLORS.length];
}

export function memberAvatarAttributes(user) {
  if(user?.avatar_url||user?.avatarURL)return '';
  return `style="background:${memberAvatarColor(user)};color:#fff"`;
}

export function applyMemberAvatarColor(node,user) {
  node.style.background=memberAvatarColor(user);
  node.style.color='#fff';
}
