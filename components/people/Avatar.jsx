// 사진이 있으면 사진, 없으면 이름 첫 글자를 파란 원에 보여 준다.
export default function Avatar({ person, size = 56 }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  return person?.photo_url
    ? <img className="il-avatar" style={style} src={person.photo_url} alt={`${person.name} 사진`} width={size} height={size} loading="lazy" />
    : <span className="il-avatar il-avatar-text" style={style} aria-hidden="true">{String(person?.name ?? '?').trim().slice(0, 1)}</span>;
}
