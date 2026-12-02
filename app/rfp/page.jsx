import './rfp.css';
import RfpClient from './RfpClient';
import { INVENTORY } from '../../modules/rfp/inventory.js';

export const metadata = { title: '제안요청서 도구 | 인트윈 AX', robots: { index: false, follow: false } };
export default function Page() { return <RfpClient inventory={INVENTORY} />; }
