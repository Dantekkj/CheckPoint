import {AiAdminSection} from './AdminSettings';
/** Reuses the same Gemini controls/status as the Master. Organization policies stay read-only. */
export default function AiTechnicalSettings(){
  return <AiAdminSection isMaster={false}/>;
}
