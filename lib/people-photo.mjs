// 프로필 사진 서버 규칙(Node 전용). 브라우저 코드는 lib/people.mjs 의 MAX_PHOTO_BYTES 만 가져다 쓴다.
import { createHash } from 'node:crypto';

export const PHOTO_BUCKET = 'p2-profile-photos';

/** 사진 보관 이름. DB 함수 p2_private.photo_name 과 같은 규칙('p_' + md5(관리번호) + '.jpg'). */
export const photoName = (employeeId) => `p_${createHash('md5').update(String(employeeId), 'utf8').digest('hex')}.jpg`;

/** JPEG 파일인지 앞 3바이트로 확인한다(확장자·Content-Type은 믿지 않는다). */
export const isJpeg = (bytes) => bytes?.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
