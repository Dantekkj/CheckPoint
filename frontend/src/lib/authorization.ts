export type UserRole='guest'|'employee'|'manager'|'admin'|'admin_master';
const roleOf=(value:UserRole|{role?:string}|string|undefined|null)=>typeof value==='string'?value:value?.role;
export const isAdminMaster=(value:UserRole|{role?:string}|string|undefined|null)=>roleOf(value)==='admin_master';
export const isManager=(value:UserRole|{role?:string}|string|undefined|null)=>['manager','admin','admin_master'].includes(roleOf(value)||'');
export const roleLabel=(value:UserRole|{role?:string}|string|undefined|null)=>({
  guest:'Convidado',admin_master:'Admin Master',admin:'Administrador',manager:'Gestor',employee:'Funcionário',leader:'Gestor',member:'Funcionário',
} as Record<string,string>)[roleOf(value)||'']||'Funcionário';
