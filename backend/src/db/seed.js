// seed.js  Popula o banco com dados iniciais realistas para demonstração.
// Simula uma equipe de TI desenvolvendo um sistema de e-commerce.Execute:
//  node src/db/seed.js(ou automaticamente via npm run seed)seed.js

const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const { runMigrations } = require('./migrate');

async function insertOrSkip(table, data) {
  const cols = Object.keys(data).join(', ');
  const placeholders = Object.keys(data).map(() => '?').join(', ');
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO ${table} (${cols}) VALUES (${placeholders})`
  );
  return await stmt.run(...Object.values(data));
}

function fakeDate(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().split('T')[0];
}

// Gera a segunda-feira de uma semana N semanas atrás
function mondayWeeksAgo(weeks) {
  const d = new Date();
  const day = d.getDay(); // 0=dom, 1=seg ...
  d.setDate(d.getDate() - day + 1 - weeks * 7);
  return d.toISOString().split('T')[0];
}

// Usuários
const HASH = bcrypt.hashSync('taskhub123', 10); // mesma senha para todos (demonstração)

const USERS = [
  { id: 'u-lider', name: 'Leonardo Munhoz',   email: 'Leonardo@taskhub.dev',  role: 'leader', position: 'Tech Lead',         avatar: 'RM', hourly_rate: 120 },
  { id: 'u-001',   name: 'Marcelo Nascimento',    email: 'Marcelo@taskhub.dev',     role: 'member', position: 'Dev Backend',       avatar: 'AC', hourly_rate: 85  },
  { id: 'u-002',   name: 'Gabriel De Lima',    email: 'Gabriel@taskhub.dev',   role: 'member', position: 'Dev Frontend',      avatar: 'BT', hourly_rate: 80  },
  { id: 'u-003',   name: 'Artur Taroco',    email: 'Artur@taskhub.dev',  role: 'member', position: 'QA Engineer',       avatar: 'CR', hourly_rate: 70  },
  { id: 'u-004',   name: 'Lucas Eduardo',   email: 'Lucas@taskhub.dev',   role: 'member', position: 'Dev Backend',       avatar: 'DF', hourly_rate: 85  },
  { id: 'u-005',   name: 'Jose Eduardo',   email: 'Jose@taskhub.dev',   role: 'member', position: 'UX Designer',       avatar: 'EM', hourly_rate: 75  },
];

(async () => {
  // Garante que as tabelas existam antes de inserir dados
  await runMigrations();

  for (const u of USERS) {
    await insertOrSkip('users', { ...u, password: HASH, is_active: 1 });
  }

  // Clientes
  const CLIENTS = [
    { id: 'c-001', name: 'Loja Virtex',      email: 'contato@virtex.com',  company: 'Virtex Comércio Ltda',  phone: '(11) 98000-0001' },
    { id: 'c-002', name: 'StartupFlow',      email: 'ceo@startupflow.io',  company: 'Flow Tecnologia S.A.',  phone: '(21) 97000-0002' },
    { id: 'c-003', name: 'Mercado Regional', email: 'ti@mercadoreg.com.br', company: 'MR Alimentos Ltda',    phone: '(31) 96000-0003' },
  ];

  for (const c of CLIENTS) {
    await insertOrSkip('clients', c);
  }

  // Projetos
  const PROJECTS = [
    {
      id: 'p-001', client_id: 'c-001',
      name: 'Plataforma E-commerce Virtex',
      description: 'Desenvolvimento completo do e-commerce da Virtex: catálogo, carrinho, checkout e painel admin.',
      status: 'active', start_date: fakeDate(60), end_date: fakeDate(-30), budget: 85000,
    },
    {
      id: 'p-002', client_id: 'c-002',
      name: 'App Mobile StartupFlow',
      description: 'Aplicativo React Native para gestão de leads da StartupFlow.',
      status: 'paused', start_date: fakeDate(90), end_date: fakeDate(0), budget: 42000,
    },
    {
      id: 'p-003', client_id: 'c-003',
      name: 'Sistema de Estoque MR',
      description: 'Sistema web para controle de estoque e fornecedores.',
      status: 'completed', start_date: fakeDate(180), end_date: fakeDate(10), budget: 28000,
    },
  ];

  for (const p of PROJECTS) {
    await insertOrSkip('projects', p);
  }

  // Tarefas do projeto principal
  const TASKS = [
    // Concluídas
    { id: 't-001', project_id: 'p-001', assignee_id: 'u-001', created_by: 'u-lider', title: 'Modelagem do banco de dados',          status: 'done',        priority: 'high',     estimated_hours: 8,  actual_hours: 9,  due_date: fakeDate(50), completed_at: fakeDate(49) },
    { id: 't-002', project_id: 'p-001', assignee_id: 'u-002', created_by: 'u-lider', title: 'Protótipo das telas no Figma',          status: 'done',        priority: 'high',     estimated_hours: 12, actual_hours: 11, due_date: fakeDate(45), completed_at: fakeDate(46) },
    { id: 't-003', project_id: 'p-001', assignee_id: 'u-003', created_by: 'u-lider', title: 'Plano de testes da sprint 1',           status: 'done',        priority: 'medium',   estimated_hours: 4,  actual_hours: 4,  due_date: fakeDate(43), completed_at: fakeDate(43) },
    { id: 't-004', project_id: 'p-001', assignee_id: 'u-001', created_by: 'u-lider', title: 'API de autenticação (JWT)',             status: 'done',        priority: 'high',     estimated_hours: 10, actual_hours: 10, due_date: fakeDate(38), completed_at: fakeDate(37) },
    { id: 't-005', project_id: 'p-001', assignee_id: 'u-004', created_by: 'u-lider', title: 'API de catálogo de produtos',           status: 'done',        priority: 'high',     estimated_hours: 12, actual_hours: 14, due_date: fakeDate(32), completed_at: fakeDate(30) },
    { id: 't-006', project_id: 'p-001', assignee_id: 'u-002', created_by: 'u-lider', title: 'Tela de listagem de produtos',          status: 'done',        priority: 'medium',   estimated_hours: 8,  actual_hours: 7,  due_date: fakeDate(28), completed_at: fakeDate(28) },
    { id: 't-007', project_id: 'p-001', assignee_id: 'u-005', created_by: 'u-lider', title: 'Design do sistema de checkout',         status: 'done',        priority: 'high',     estimated_hours: 6,  actual_hours: 6,  due_date: fakeDate(25), completed_at: fakeDate(26) },
    { id: 't-008', project_id: 'p-001', assignee_id: 'u-003', created_by: 'u-lider', title: 'Testes de regressão sprint 2',          status: 'done',        priority: 'medium',   estimated_hours: 6,  actual_hours: 7,  due_date: fakeDate(20), completed_at: fakeDate(19) },
    { id: 't-009', project_id: 'p-001', assignee_id: 'u-001', created_by: 'u-lider', title: 'Integração gateway de pagamento',       status: 'done',        priority: 'critical', estimated_hours: 16, actual_hours: 18, due_date: fakeDate(18), completed_at: fakeDate(17) },
    { id: 't-010', project_id: 'p-001', assignee_id: 'u-004', created_by: 'u-lider', title: 'API de carrinho de compras',            status: 'done',        priority: 'high',     estimated_hours: 10, actual_hours: 10, due_date: fakeDate(15), completed_at: fakeDate(15) },
    // Em progresso
    { id: 't-011', project_id: 'p-001', assignee_id: 'u-002', created_by: 'u-lider', title: 'Tela de checkout (front)',              status: 'in_progress', priority: 'high',     estimated_hours: 10, actual_hours: 5,  due_date: fakeDate(-5)  },
    { id: 't-012', project_id: 'p-001', assignee_id: 'u-001', created_by: 'u-lider', title: 'Painel administrativo — pedidos',       status: 'in_progress', priority: 'high',     estimated_hours: 14, actual_hours: 8,  due_date: fakeDate(-7)  },
    { id: 't-013', project_id: 'p-001', assignee_id: 'u-005', created_by: 'u-lider', title: 'Redesign da página inicial',            status: 'in_progress', priority: 'medium',   estimated_hours: 8,  actual_hours: 3,  due_date: fakeDate(-10) },
    // Em revisão
    { id: 't-014', project_id: 'p-001', assignee_id: 'u-004', created_by: 'u-lider', title: 'Módulo de cupons de desconto',          status: 'review',      priority: 'medium',   estimated_hours: 8,  actual_hours: 9,  due_date: fakeDate(-3)  },
    { id: 't-015', project_id: 'p-001', assignee_id: 'u-003', created_by: 'u-lider', title: 'Testes de performance da API',          status: 'review',      priority: 'high',     estimated_hours: 6,  actual_hours: 6,  due_date: fakeDate(-4)  },
    // Pendentes
    { id: 't-016', project_id: 'p-001', assignee_id: 'u-002', created_by: 'u-lider', title: 'Integração com sistema de frete',       status: 'todo',        priority: 'medium',   estimated_hours: 8,  actual_hours: 0,  due_date: fakeDate(-15) },
    { id: 't-017', project_id: 'p-001', assignee_id: 'u-001', created_by: 'u-lider', title: 'API de relatórios de vendas',           status: 'todo',        priority: 'low',      estimated_hours: 10, actual_hours: 0,  due_date: fakeDate(-20) },
    { id: 't-018', project_id: 'p-001', assignee_id: 'u-004', created_by: 'u-lider', title: 'Sistema de notificações por e-mail',    status: 'todo',        priority: 'medium',   estimated_hours: 6,  actual_hours: 0,  due_date: fakeDate(-18) },
    { id: 't-019', project_id: 'p-001', assignee_id: 'u-003', created_by: 'u-lider', title: 'Testes de segurança (OWASP)',           status: 'todo',        priority: 'high',     estimated_hours: 8,  actual_hours: 0,  due_date: fakeDate(-22) },
    { id: 't-020', project_id: 'p-001', assignee_id: 'u-005', created_by: 'u-lider', title: 'Manual do usuário (UX Writing)',        status: 'todo',        priority: 'low',      estimated_hours: 4,  actual_hours: 0,  due_date: fakeDate(-25) },
  ];

  for (const t of TASKS) {
    await insertOrSkip('tasks', t);
  }

  // Logs de desempenho (8 semanas)
  const PERFORMANCE = [
    // Marcelo Nascimento
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(8), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 92 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(7), tasks_done: 3, tasks_late: 0, hours_logged: 42, score: 95 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(6), tasks_done: 2, tasks_late: 1, hours_logged: 40, score: 78 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(5), tasks_done: 3, tasks_late: 0, hours_logged: 44, score: 96 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(4), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 88 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(3), tasks_done: 1, tasks_late: 1, hours_logged: 30, score: 62 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(2), tasks_done: 2, tasks_late: 0, hours_logged: 40, score: 90 },
    { id: uuidv4(), user_id: 'u-001', week_start: mondayWeeksAgo(1), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 89 },
    // Gabriel De Lima
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(8), tasks_done: 2, tasks_late: 1, hours_logged: 35, score: 72 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(7), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 84 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(6), tasks_done: 3, tasks_late: 0, hours_logged: 42, score: 91 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(5), tasks_done: 1, tasks_late: 1, hours_logged: 28, score: 58 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(4), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 82 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(3), tasks_done: 3, tasks_late: 0, hours_logged: 44, score: 93 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(2), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 85 },
    { id: uuidv4(), user_id: 'u-002', week_start: mondayWeeksAgo(1), tasks_done: 1, tasks_late: 0, hours_logged: 32, score: 79 },
    // Artur Taroco
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(8), tasks_done: 3, tasks_late: 0, hours_logged: 36, score: 90 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(7), tasks_done: 2, tasks_late: 0, hours_logged: 34, score: 87 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(6), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 88 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(5), tasks_done: 3, tasks_late: 0, hours_logged: 40, score: 94 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(4), tasks_done: 1, tasks_late: 1, hours_logged: 24, score: 55 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(3), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 83 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(2), tasks_done: 3, tasks_late: 0, hours_logged: 40, score: 92 },
    { id: uuidv4(), user_id: 'u-003', week_start: mondayWeeksAgo(1), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 88 },
    // Lucas Eduardo
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(8), tasks_done: 1, tasks_late: 2, hours_logged: 30, score: 48 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(7), tasks_done: 2, tasks_late: 1, hours_logged: 36, score: 68 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(6), tasks_done: 3, tasks_late: 0, hours_logged: 42, score: 88 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(5), tasks_done: 3, tasks_late: 0, hours_logged: 44, score: 93 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(4), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 85 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(3), tasks_done: 2, tasks_late: 0, hours_logged: 40, score: 86 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(2), tasks_done: 3, tasks_late: 0, hours_logged: 44, score: 92 },
    { id: uuidv4(), user_id: 'u-004', week_start: mondayWeeksAgo(1), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 84 },
    // Jose Eduardo
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(8), tasks_done: 2, tasks_late: 0, hours_logged: 34, score: 86 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(7), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 88 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(6), tasks_done: 1, tasks_late: 1, hours_logged: 28, score: 60 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(5), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 84 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(4), tasks_done: 3, tasks_late: 0, hours_logged: 40, score: 92 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(3), tasks_done: 2, tasks_late: 0, hours_logged: 36, score: 87 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(2), tasks_done: 2, tasks_late: 0, hours_logged: 38, score: 89 },
    { id: uuidv4(), user_id: 'u-005', week_start: mondayWeeksAgo(1), tasks_done: 1, tasks_late: 0, hours_logged: 30, score: 77 },
  ];

  for (const p of PERFORMANCE) {
    await insertOrSkip('performance_logs', p);
  }

// Pagamentos
const PAYMENTS = [
  { id: 'pay-001', payer_id: 'u-lider', payee_id: 'u-001', amount: 8500,  method: 'pix', pix_key: 'Marcelo@taskhub.dev',    reference: 'Pagamento Abril/2025',  status: 'completed', paid_at: fakeDate(35) },
  { id: 'pay-002', payer_id: 'u-lider', payee_id: 'u-002', amount: 7200,  method: 'pix', pix_key: 'Gabriel@taskhub.dev',  reference: 'Pagamento Abril/2025',  status: 'completed', paid_at: fakeDate(35) },
  { id: 'pay-003', payer_id: 'u-lider', payee_id: 'u-003', amount: 6300,  method: 'pix', pix_key: 'Artur@taskhub.dev', reference: 'Pagamento Abril/2025',  status: 'completed', paid_at: fakeDate(35) },
  { id: 'pay-004', payer_id: 'u-lider', payee_id: 'u-004', amount: 8500,  method: 'pix', pix_key: 'Lucas@taskhub.dev',  reference: 'Pagamento Abril/2025',  status: 'completed', paid_at: fakeDate(35) },
  { id: 'pay-005', payer_id: 'u-lider', payee_id: 'u-005', amount: 6750,  method: 'pix', pix_key: 'Jose@taskhub.dev',  reference: 'Pagamento Abril/2025',  status: 'completed', paid_at: fakeDate(35) },
  { id: 'pay-006', payer_id: 'u-lider', payee_id: 'u-001', amount: 8500,  method: 'pix', pix_key: 'Marcelo@taskhub.dev',    reference: 'Pagamento Maio/2025',   status: 'completed', paid_at: fakeDate(5)  },
  { id: 'pay-007', payer_id: 'u-lider', payee_id: 'u-002', amount: 7200,  method: 'pix', pix_key: 'Gabriel@taskhub.dev',  reference: 'Pagamento Maio/2025',   status: 'completed', paid_at: fakeDate(5)  },
  { id: 'pay-008', payer_id: 'u-lider', payee_id: 'u-003', amount: 6300,  method: 'pix', pix_key: 'Artur@taskhub.dev', reference: 'Pagamento Maio/2025',   status: 'pending',   paid_at: null         },
  { id: 'pay-009', payer_id: 'u-lider', payee_id: 'u-004', amount: 8500,  method: 'pix', pix_key: 'Lucas@taskhub.dev',  reference: 'Pagamento Maio/2025',   status: 'pending',   paid_at: null         },
  { id: 'pay-010', payer_id: 'u-lider', payee_id: 'u-005', amount: 6750,  method: 'pix', pix_key: 'Jose@taskhub.dev',  reference: 'Pagamento Maio/2025',   status: 'pending',   paid_at: null         },
];

for (const p of PAYMENTS) {
  await insertOrSkip('payments', p);
}

// Transações financeiras (receitas e despesas)
const TRANSACTIONS = [
  // Receitas (pagamentos dos clientes)
  { id: uuidv4(), project_id: 'p-001', type: 'income',  category: 'Serviço',   description: 'Entrada inicial — Virtex (50%)',  amount: 42500, date: fakeDate(58) },
  { id: uuidv4(), project_id: 'p-001', type: 'income',  category: 'Serviço',   description: 'Segunda parcela — Virtex (30%)', amount: 25500, date: fakeDate(20) },
  { id: uuidv4(), project_id: 'p-002', type: 'income',  category: 'Serviço',   description: 'Entrada inicial — StartupFlow',  amount: 21000, date: fakeDate(88) },
  { id: uuidv4(), project_id: 'p-003', type: 'income',  category: 'Serviço',   description: 'Pagamento final — MR Alimentos', amount: 28000, date: fakeDate(12) },
  // Despesas
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Licença',   description: 'Licença AWS — Maio',             amount: 890,   date: fakeDate(5)  },
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Licença',   description: 'Licença AWS — Abril',            amount: 890,   date: fakeDate(35) },
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Ferramenta',description: 'Figma Pro — time design',        amount: 450,   date: fakeDate(40) },
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Marketing', description: 'Anúncio LinkedIn — recrutamento', amount: 300,  date: fakeDate(55) },
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Equipe',    description: 'Pagamentos equipe — Abril',      amount: 37250, date: fakeDate(35) },
  { id: uuidv4(), project_id: 'p-001', type: 'expense', category: 'Equipe',    description: 'Pagamentos equipe — Maio (parcial)', amount: 15700, date: fakeDate(5) },
];

for (const t of TRANSACTIONS) {
  await insertOrSkip('transactions', t);
}

console.log('[SEED] Banco populado com sucesso!');
console.log('');
console.log('Usuários disponíveis para login:');
console.log('  Líder   → Leonardo@taskhub.dev  / taskhub123');
console.log('  Membro  → Marcelo@taskhub.dev     / taskhub123');
console.log('  Membro  → Gabriel@taskhub.dev   / taskhub123');
console.log('  Membro  → Artur@taskhub.dev     / taskhub123');
console.log('  Membro  → Lucas@taskhub.dev     / taskhub123');
console.log('  Membro  → Jose@taskhub.dev      / taskhub123');
})();