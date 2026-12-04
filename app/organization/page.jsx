import { redirect } from 'next/navigation';

// 조직도는 /people/org 로 옮겼다. 옛 즐겨찾기를 새 주소로 안내한다.
export default function OrganizationPage() {
  redirect('/people/org');
}
