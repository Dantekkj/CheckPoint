# ChechPoint COSMOS

Plataforma web para organização de equipes, acompanhamento de tarefas e comunicação interna. O sistema reúne o controle de atividades, a validação de entregas, a gestão de documentos e solicitações em um único ambiente, com acesso definido pelo papel e pelas permissões de cada usuário.

## Funcionalidades

- **Visão geral:** indicadores de desempenho, tarefas, aprovações, prioridades e atividades recentes.
- **Tarefas:** criação, edição, filtros, busca, comentários, visualização em lista ou Kanban e acompanhamento de prazos.
- **Duplo check-in:** o executor registra a entrega e o validador aprova ou devolve a tarefa para correção. O histórico das decisões é preservado.
- **Equipes e usuários:** gestão de membros, perfis, atribuições e permissões conforme a hierarquia da organização.
- **Solicitações:** abertura e acompanhamento de demandas por texto ou áudio, com anexos, prazos, prioridades e histórico; conversão em tarefa por usuários autorizados.
- **Documentos:** upload, download autenticado, visualização, assinatura visual, rejeição e histórico. A assinatura visual não equivale a uma assinatura digital certificada.
- **Comunicação:** ramais internos, mensagens e notificações com atualização em tempo real por WebSocket.
- **Calendário:** acompanhamento de compromissos e prazos.
- **Assistente de IA opcional:** sugestões, transcrição de áudio, rascunhos de tarefas e eventos, com consentimento do usuário e revisão das propostas.
- **Segurança:** autenticação por sessão, verificação em duas etapas (2FA), autorização por perfil, auditoria e backups.
- **Interface:** layout responsivo, temas claro e escuro, busca global e modo foco.

## Tecnologias

| Camada | Tecnologias |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, CSS e Lucide React |
| Backend | Node.js, Express e API REST |
| Banco de dados | SQLite (`sqlite3` e `node:sqlite`) |
| Comunicação em tempo real | WebSocket (`ws`) |
| Autenticação | JWT, cookies HttpOnly, bcrypt e 2FA |
| Testes | Node Test Runner, Playwright e axe-core |
| Implantação | Docker e Docker Compose (opcionais) |

## Requisitos

- Node.js **22.13 ou superior** e npm.
- Conexão com a internet para instalar as dependências na primeira execução.
- `mkcert` para o HTTPS local automático. No Windows, instale-o com `winget install --id FiloSottile.mkcert -e` e abra um novo terminal. Em outros sistemas, utilize o gerenciador de pacotes correspondente.

## Como executar

Extraia o projeto e abra um terminal na pasta `CheckPoint`, onde está o `package.json` principal.

```bash
npm ci
npm run dev
```

O primeiro comando instala as dependências dos dois workspaces. O inicializador de desenvolvimento também instala dependências automaticamente se estiverem ausentes ou incompatíveis. A API usa a porta `3000` e o Vite usa a porta `5173`, por padrão. Abra a URL exibida no terminal (normalmente `https://localhost:5173`).

Para testar somente no computador sem `mkcert`, no PowerShell:

```powershell
$env:CHECKPOINT_HTTPS = "0"
npm run dev
```

Nesse caso, abra a URL HTTP informada pelo terminal. Não use HTTP em rede local para dados reais. Para acessar pelo celular e usar o microfone, utilize a URL HTTPS de rede exibida no terminal, conecte os dispositivos à mesma rede privada e confie apenas no certificado público da autoridade local do `mkcert`. Nunca compartilhe a chave privada da autoridade certificadora.

### Contas e acesso

A cópia que contém `checkpoint.db` e o `.env` original utiliza as contas existentes. Não é necessário recriar o banco nem executar o seed.

Em uma instalação realmente nova (sem banco e sem `.env`), o inicializador prepara a configuração local e provisiona um Admin Master (`admin@checkpoint.com`). A senha temporária aleatória é exibida uma única vez no terminal; sua troca e a configuração de 2FA são obrigatórias. O cadastro público é desativado por padrão e novas contas são gerenciadas por usuários autorizados.

| Perfil | Responsabilidade |
| --- | --- |
| `admin_master` | Administração principal, políticas, privacidade e gestão de acesso |
| `admin` | Administração conforme as permissões atribuídas |
| `manager` | Gestão de equipe e acompanhamento de atividades dentro do seu escopo |
| `employee` | Execução e acompanhamento das atividades às quais possui acesso |

### Fluxo de tarefas

```text
pending -> executor_done -> approved
                 |
                 +-> returned -> executor_done
```

O executor realiza o primeiro check-in. O validador realiza o segundo, aprovando a entrega ou devolvendo-a para ajuste. A autorização e as regras de negócio são verificadas no backend.

## Estrutura do projeto

```text
CheckPoint/
├── backend/
│   ├── src/
│   │   ├── controllers/   # Regras de negócio e operações da API
│   │   ├── db/            # Migrações, esquemas e seed de demonstração
│   │   ├── middlewares/   # Autenticação, segurança e erros
│   │   ├── routes/        # Endpoints REST
│   │   ├── services/      # Autorização, IA, arquivos e outros serviços
│   │   ├── app.js         # Configuração do Express
│   │   ├── config.js      # Configuração do servidor
│   │   ├── database.js    # Acesso ao SQLite
│   │   └── websocket.js   # Comunicação em tempo real
│   └── test/             # Testes automatizados
├── frontend/
│   ├── public/            # Recursos estáticos
│   ├── src/
│   │   ├── components/    # Componentes reutilizáveis
│   │   ├── lib/           # Cliente da API e utilitários
│   │   ├── pages/         # Telas da aplicação
│   │   ├── App.tsx        # Navegação, sessão e interface principal
│   │   └── styles.css     # Estilos e temas
│   └── vite.config.ts
├── scripts/               # Inicialização, diagnóstico, backup e testes
├── backups/               # Cópias de segurança locais
├── .env.example           # Modelo de configuração (sem segredos)
├── checkpoint.db          # Banco local, quando presente
├── Dockerfile
├── compose.yaml
├── iniciar.js
├── package.json
└── README.md
```

## Configuração

O `.env.example` contém as opções disponíveis. Em uma instalação nova, o inicializador gera as chaves necessárias. Não sobrescreva o `.env` de uma instalação existente.

| Variável | Finalidade |
| --- | --- |
| `PORT` | Porta da API (3000 por padrão) |
| `FRONTEND_PORT` | Porta de desenvolvimento (5173 por padrão) |
| `DB_PATH` | Caminho do SQLite (`checkpoint.db` por padrão) |
| `UPLOAD_DIR` | Diretório de arquivos enviados |
| `BACKUP_DIR` | Diretório de backups |
| `JWT_SECRET` | Segredo de autenticação |
| `CHECKPOINT_MASTER_KEY` | Chave de proteção de segredos (32 bytes em Base64) |
| `APP_ORIGIN` | Origem pública HTTPS em produção |
| `AI_PROVIDER` / `TRANSCRIPTION_PROVIDER` | Configuração opcional dos provedores de IA |

### Inteligência artificial

O sistema não depende da IA para as operações manuais. A configuração do Gemini é feita na área administrativa por usuários autorizados, com aprovação de privacidade, chave válida e modelo disponível. A chave fica protegida no servidor. O código também contém adaptadores para endpoints compatíveis com Chat Completions e Ollama, configuráveis pelo ambiente. Não exponha chaves no frontend. O envio de texto ou áudio à IA requer consentimento e as propostas devem ser revisadas antes de serem aplicadas.

## Comandos úteis

| Comando | Finalidade |
| --- | --- |
| `npm run dev` | Iniciar o ambiente de desenvolvimento |
| `npm run typecheck` | Verificar os tipos do frontend |
| `npm run build` | Compilar o frontend para `frontend/dist` |
| `npm start` | Iniciar o servidor com o frontend compilado |
| `npm test` | Executar os testes automatizados do backend |
| `npm run test:visual` | Executar testes visuais (requer navegador compatível) |
| `npm run backup` | Criar backup do banco |
| `npm run dados:backup` | Gerar backup de dados |
| `npm run dados:diagnostico` | Localizar e verificar instalações e bancos |
| `npm run admin:recuperar` | Executar o procedimento de recuperação administrativa |

## Persistência e segurança

- Mantenha o banco SQLite, o `.env` original, os uploads e os backups juntos. O mecanismo de proteção da instalação verifica o vínculo entre banco e chaves.
- Não copie apenas o arquivo `.db` enquanto o servidor estiver em execução: use o procedimento de backup para preservar alterações no WAL.
- Para acessar os mesmos dados em vários computadores, conecte-se à mesma instância do servidor; não crie bancos independentes em cada máquina.
- Não execute o seed de demonstração sobre o banco real. Ele não é necessário para iniciar o sistema.
- Não publique `.env`, bancos, backups, uploads ou chaves privadas HTTPS no GitHub. Utilize o `.gitignore` e confira o conteúdo antes de enviar.

## Execução com frontend compilado

```bash
npm ci
npm run build
npm start
```

Esse procedimento requer banco e configuração previamente preparados. Para produção, configure HTTPS por meio de um proxy confiável, `NODE_ENV=production`, `APP_ORIGIN` e os segredos originais. Encaminhe as conexões WebSocket em `/ws`. Mantenha o banco e os arquivos privados em armazenamento persistente.

O projeto inclui `Dockerfile` e `compose.yaml`. Antes de usar Docker, prepare o volume `checkpoint-data`, restaure o banco e os segredos correspondentes e configure o ambiente de produção, incluindo a chave mestra. O caminho configurado para o banco no container é `/data/chechpoint.db`. Se estiver migrando um volume antigo, restaure a cópia consistente do banco nesse caminho antes de iniciar; a imagem não inclui o banco local. A configuração de implantação deve ser validada no ambiente de destino.

## Observação sobre nomenclatura

O nome ChechPoint é usado neste documento e nos identificadores renomeados. Os identificadores existentes `checkpoint.db`, `CHECKPOINT_*` e as referências originais a CheckPoint COSMOS foram mantidos para preservar compatibilidade com a instalação atual.
