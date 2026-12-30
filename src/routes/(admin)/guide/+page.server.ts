import { bodyLimit } from '#lib/server/limit.ts';
import { maxUpload } from '#lib/server/storage/local.ts';

// 안내에 이 서버에서 실제로 쓰는 상한을 적는다.
export const load = () => ({ maxUpload: maxUpload(), bodyLimit: bodyLimit() });
