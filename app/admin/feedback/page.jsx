import FeedbackAdmin from '../../../components/admin/FeedbackAdmin';

export const metadata = { title: '의견함' };

export default function Page() {
  return <><div className="portal-intro"><h1>의견함</h1>
    <p className="muted">직원이 ‘의견 보내기’로 보낸 모든 의견입니다. Urgent 의견은 Claude가 자동으로 수정안을 만들고 GitHub 초안 PR로 올립니다(병합해야 반영).</p></div>
    <FeedbackAdmin /></>;
}
