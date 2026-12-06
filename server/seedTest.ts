import { DatabaseSync } from 'node:sqlite';
import { calculateFinancialMetrics } from '../src/types/ppm.ts';
import { hashPassword } from './db.ts';

/**
 * Popula exclusivamente o ambiente TEST com uma organização demonstrativa isolada.
 * O ambiente OFFICIAL permanece completamente vazio de dados fictícios e unidades.
 */
export function ensureTestEnvironmentSeeded(db: DatabaseSync): void {
  const existingOrg = db.prepare('SELECT id FROM organizations WHERE id = ?').get('org-demo-test');
  if (existingOrg) return;

  const now = new Date();
  const isoNow = now.toISOString();
  const today = isoNow.slice(0, 10);
  const daysAgo = (n: number) => {
    const d = new Date(now.getTime() - n * 86400000);
    return d.toISOString().slice(0, 10);
  };
  const daysAhead = (n: number) => {
    const d = new Date(now.getTime() + n * 86400000);
    return d.toISOString().slice(0, 10);
  };

  const currentPeriod = '2026-W49';
  const prevPeriod = '2026-W48';
  const orgId = 'org-demo-test';

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO organizations (id, code, name, taxId, segment, baseCurrency, currentPeriod, onboardingCompleted, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orgId,
      'DEMO-TEST',
      'Horizonte Infraestrutura & Energia (Sandbox TEST)',
      '12.345.678/0001-90',
      'Infraestrutura & Energia',
      'BRL',
      currentPeriod,
      1,
      isoNow,
    );

    // Câmbio demonstrativo
    const rates = [
      ['BRL', 1],
      ['USD', 5.45],
      ['EUR', 5.90],
      ['GBP', 6.85],
    ] as const;
    for (const [currency, rate] of rates) {
      db.prepare(`
        INSERT INTO exchange_rates (id, organizationId, currency, rateToBase, updatedAt, updatedBy)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(`rate-${currency.toLowerCase()}`, orgId, currency, rate, isoNow, 'PMO Sandbox');
    }

    // Unidades do ambiente TEST (dinâmicas, nunca fixas no código da aplicação)
    const units = [
      {
        id: 'unit-test-1',
        code: 'U-ENG',
        name: 'Engenharia e Expansão',
        description: 'Projetos de ampliação industrial, subestações e infraestrutura civil.',
        responsibleName: 'Mariana Alencar',
        status: 'Ativa',
      },
      {
        id: 'unit-test-2',
        code: 'U-SUP',
        name: 'Suprimentos e Logística',
        description: 'Modernização portuária, centros de distribuição e cadeia de suprimentos.',
        responsibleName: 'Ricardo Nogueira',
        status: 'Ativa',
      },
      {
        id: 'unit-test-3',
        code: 'U-DIG',
        name: 'Transformação Digital',
        description: 'Sistemas corporativos ERP, automação operacional e cibersegurança.',
        responsibleName: 'Camila Vasconcelos',
        status: 'Ativa',
      },
    ];
    for (const u of units) {
      db.prepare(`
        INSERT INTO units (id, organizationId, code, name, description, responsibleName, status, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(u.id, orgId, u.code, u.name, u.description, u.responsibleName, u.status, isoNow);
    }

    // Usuários demonstrativos para os 3 perfis no ambiente TEST
    // Nota: em TEST, também há login rápido de sandbox via endpoint dedicado /api/auth/demo-login
    const demoPassHash = hashPassword('Sandbox@2026');
    const users = [
      {
        id: 'usr-test-admin',
        name: 'Helena Costa (PMO Admin)',
        email: 'pmo.admin@sandbox.local',
        role: 'ADMINISTRATIVO',
        unitIds: [],
        projectIds: [],
      },
      {
        id: 'usr-test-manager',
        name: 'Carlos Eduardo Mendes (Gerente)',
        email: 'gerente.projetos@sandbox.local',
        role: 'USUÁRIO',
        unitIds: ['unit-test-1', 'unit-test-2'],
        projectIds: ['proj-test-1', 'proj-test-2', 'proj-test-3', 'proj-test-4'],
      },
      {
        id: 'usr-test-viewer',
        name: 'Roberto Almeida (Diretoria)',
        email: 'diretoria@sandbox.local',
        role: 'VISUALIZADOR',
        unitIds: [],
        projectIds: [],
      },
    ];
    for (const usr of users) {
      db.prepare(`
        INSERT INTO users (id, organizationId, name, email, passwordHash, role, active, canExport, unitIdsJson, projectIdsJson, lastAccess, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)
      `).run(
        usr.id,
        orgId,
        usr.name,
        usr.email,
        demoPassHash,
        usr.role,
        JSON.stringify(usr.unitIds),
        JSON.stringify(usr.projectIds),
        isoNow,
        isoNow,
      );
    }

    // Programas
    const programs = [
      {
        id: 'prog-test-1',
        code: 'PRG-EXP-26',
        name: 'Expansão Capacidade Energética 2026',
        description: 'Conjunto de investimentos críticos em geração e distribuição elétrica.',
        unitId: 'unit-test-1',
        sponsor: 'Roberto Almeida',
        managerName: 'Mariana Alencar',
        startDate: '2026-01-15',
        expectedEndDate: '2026-12-20',
        status: 'Atenção',
        approvedBudget: 24500000,
        currency: 'BRL',
      },
      {
        id: 'prog-test-2',
        code: 'PRG-DIG-26',
        name: 'Plataforma Integrada de Operações',
        description: 'Unificação de ERP, telemetria e governança digital das unidades.',
        unitId: 'unit-test-3',
        sponsor: 'Roberto Almeida',
        managerName: 'Camila Vasconcelos',
        startDate: '2026-02-01',
        expectedEndDate: '2026-11-30',
        status: 'Em andamento',
        approvedBudget: 6800000,
        currency: 'BRL',
      },
    ];
    for (const p of programs) {
      db.prepare(`
        INSERT INTO programs (id, organizationId, code, name, description, unitId, sponsor, managerName, startDate, expectedEndDate, status, approvedBudget, currency, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        p.id,
        orgId,
        p.code,
        p.name,
        p.description,
        p.unitId,
        p.sponsor,
        p.managerName,
        p.startDate,
        p.expectedEndDate,
        p.status,
        p.approvedBudget,
        p.currency,
        isoNow,
      );
    }

    // Projetos
    const projects = [
      {
        id: 'proj-test-1',
        code: 'PRJ-001',
        name: 'Subestação Sul 230kV',
        unitId: 'unit-test-1',
        programId: 'prog-test-1',
        description: 'Implantação da nova subestação de alta tensão e linha de interligação.',
        managerId: 'usr-test-manager',
        managerName: 'Carlos Eduardo Mendes',
        sponsor: 'Roberto Almeida',
        startDate: '2026-01-20',
        expectedEndDate: '2026-11-15',
        approvedBudget: 14500000,
        currency: 'BRL',
        priority: 'Crítica',
        status: 'Crítico',
        physicalProgress: 64,
        financialProgress: 71,
        budget: 14500000,
        ytdBooked: 8420000,
        committed: 12100000,
        remainingToCommit: 3750000,
        manualOverride: true,
      },
      {
        id: 'proj-test-2',
        code: 'PRJ-002',
        name: 'Adequação Ambiental Planta Norte',
        unitId: 'unit-test-1',
        programId: 'prog-test-1',
        description: 'Sistema de tratamento de efluentes e monitoramento contínuo de emissões.',
        managerId: 'usr-test-manager',
        managerName: 'Carlos Eduardo Mendes',
        sponsor: 'Mariana Alencar',
        startDate: '2026-03-01',
        expectedEndDate: '2026-10-30',
        approvedBudget: 10000000,
        currency: 'BRL',
        priority: 'Alta',
        status: 'No prazo',
        physicalProgress: 78,
        financialProgress: 74,
        budget: 10000000,
        ytdBooked: 6150000,
        committed: 8200000,
        remainingToCommit: 1650000,
        manualOverride: true,
      },
      {
        id: 'proj-test-3',
        code: 'PRJ-003',
        name: 'Terminal Logístico Intermodal',
        unitId: 'unit-test-2',
        programId: null,
        description: 'Ampliação do pátio ferroviário e docas automatizadas de carregamento.',
        managerId: 'usr-test-manager',
        managerName: 'Ricardo Nogueira',
        sponsor: 'Roberto Almeida',
        startDate: '2026-02-10',
        expectedEndDate: '2026-12-10',
        approvedBudget: 2100000,
        currency: 'USD',
        priority: 'Alta',
        status: 'Atrasado',
        physicalProgress: 42,
        financialProgress: 56,
        budget: 2100000,
        ytdBooked: 940000,
        committed: 1580000,
        remainingToCommit: 690000,
        manualOverride: true,
      },
      {
        id: 'proj-test-4',
        code: 'PRJ-004',
        name: 'Migração ERP Financeiro S/4',
        unitId: 'unit-test-3',
        programId: 'prog-test-2',
        description: 'Substituição do legado contábil e integração fiscal em tempo real.',
        managerId: 'usr-test-manager',
        managerName: 'Camila Vasconcelos',
        sponsor: 'Roberto Almeida',
        startDate: '2026-02-15',
        expectedEndDate: '2026-11-30',
        approvedBudget: 4800000,
        currency: 'BRL',
        priority: 'Alta',
        status: 'Atenção',
        physicalProgress: 58,
        financialProgress: 60,
        budget: 4800000,
        ytdBooked: 2450000,
        committed: 3600000,
        remainingToCommit: 1200000,
        manualOverride: false,
      },
      {
        id: 'proj-test-5',
        code: 'PRJ-005',
        name: 'SOC & Zero Trust Corporativo',
        unitId: 'unit-test-3',
        programId: 'prog-test-2',
        description: 'Implantação de autenticação multifator e monitoramento contínuo 24x7.',
        managerId: 'usr-test-admin',
        managerName: 'Camila Vasconcelos',
        sponsor: 'Roberto Almeida',
        startDate: '2026-01-10',
        expectedEndDate: '2026-09-15',
        approvedBudget: 2000000,
        currency: 'BRL',
        priority: 'Média',
        status: 'Concluído',
        physicalProgress: 100,
        financialProgress: 96,
        budget: 2000000,
        ytdBooked: 1920000,
        committed: 1920000,
        remainingToCommit: 0,
        manualOverride: true,
      },
      {
        id: 'proj-test-6',
        code: 'PRJ-006',
        name: 'Automação Frota Pátio Leste',
        unitId: 'unit-test-2',
        programId: null,
        description: 'Telemetria embarcada e roteirização dinâmica de caminhões.',
        managerId: 'usr-test-admin',
        managerName: 'Ricardo Nogueira',
        sponsor: 'Mariana Alencar',
        startDate: '2026-07-01',
        expectedEndDate: '2027-02-28',
        approvedBudget: 450000,
        currency: 'EUR',
        priority: 'Baixa',
        status: 'Não iniciado',
        physicalProgress: 0,
        financialProgress: 0,
        budget: 450000,
        ytdBooked: 0,
        committed: 45000,
        remainingToCommit: 405000,
        manualOverride: false,
      },
    ];

    for (const prj of projects) {
      db.prepare(`
        INSERT INTO projects (
          id, organizationId, code, name, unitId, programId, description,
          managerId, managerName, sponsor, startDate, expectedEndDate,
          approvedBudget, currency, priority, status, physicalProgress, financialProgress,
          archived, updatedAt, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        prj.id,
        orgId,
        prj.code,
        prj.name,
        prj.unitId,
        prj.programId,
        prj.description,
        prj.managerId,
        prj.managerName,
        prj.sponsor,
        prj.startDate,
        prj.expectedEndDate,
        prj.approvedBudget,
        prj.currency,
        prj.priority,
        prj.status,
        prj.physicalProgress,
        prj.financialProgress,
        isoNow,
        isoNow,
      );

      const fin = calculateFinancialMetrics({
        budget: prj.budget,
        ytdBooked: prj.ytdBooked,
        committed: prj.committed,
        remainingToCommit: prj.remainingToCommit,
        manualRemainingOverride: prj.manualOverride,
      });

      db.prepare(`
        INSERT INTO project_financials (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, manualRemainingOverride, forecast, expectedDeviation, updatedByName, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `fin-${prj.id}`,
        orgId,
        prj.id,
        prj.currency,
        fin.budget,
        fin.ytdBooked,
        fin.committed,
        fin.remainingToCommit,
        prj.manualOverride ? 1 : 0,
        fin.forecast,
        fin.expectedDeviation,
        'Helena Costa (PMO Admin)',
        isoNow,
      );

      db.prepare(`
        INSERT INTO financial_history (
          id, organizationId, projectId, currency, budget, ytdBooked, committed,
          remainingToCommit, forecast, expectedDeviation, source, changedByName, note, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Inicial', 'Helena Costa (PMO Admin)', 'Linha de base inicial do portfólio', ?)
      `).run(
        `fh-${prj.id}`,
        orgId,
        prj.id,
        prj.currency,
        fin.budget,
        fin.ytdBooked,
        fin.committed,
        fin.remainingToCommit,
        fin.forecast,
        fin.expectedDeviation,
        isoNow,
      );
    }

    // Entregas & Riscos dos projetos
    const deliverables = [
      ['del-1', 'proj-test-1', 'Bases civis dos transformadores principais', daysAgo(12), 'Concluída', 'Carlos Eduardo Mendes', 100],
      ['del-2', 'proj-test-1', 'Entrega do transformador 230/69kV em campo', daysAhead(8), 'Atrasada', 'Carlos Eduardo Mendes', 65],
      ['del-3', 'proj-test-2', 'Comissionamento dos tanques de neutralização', daysAhead(14), 'Em andamento', 'Carlos Eduardo Mendes', 80],
      ['del-4', 'proj-test-3', 'Montagem das pontes rolantes automatizadas', daysAhead(22), 'Em andamento', 'Ricardo Nogueira', 45],
      ['del-5', 'proj-test-4', 'Testes integrados (UAT) módulo tesouraria', daysAhead(10), 'Em andamento', 'Camila Vasconcelos', 70],
    ] as const;

    for (const [id, projectId, title, dueDate, status, ownerName, completionPct] of deliverables) {
      db.prepare(`
        INSERT INTO project_deliverables (id, organizationId, projectId, title, dueDate, status, ownerName, completionPct, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, orgId, projectId, title, dueDate, status, ownerName, completionPct, isoNow);
    }

    const risks = [
      ['risk-1', 'proj-test-1', 'Atraso alfandegário de disjuntores SF6 importados', 'Suprimentos', 'Alta', 'Alto', 'Acionar despachante expresso e rota aérea alternativa para componentes críticos.', 'Carlos Eduardo Mendes', 'Ativo'],
      ['risk-2', 'proj-test-3', 'Reajuste de aço estrutural acima da reserva de contingência', 'Custo', 'Média', 'Alto', 'Negociar lote fechado com fornecedor secundário homologado.', 'Ricardo Nogueira', 'Ativo'],
      ['risk-3', 'proj-test-4', 'Indisponibilidade de usuários-chave no fechamento contábil mensal', 'Operação', 'Média', 'Médio', 'Alocar equipe dedicada de backup durante a janela de corte.', 'Camila Vasconcelos', 'Monitorado'],
    ] as const;

    for (const [id, projectId, title, category, probability, impact, mitigationPlan, ownerName, status] of risks) {
      db.prepare(`
        INSERT INTO project_risks (id, organizationId, projectId, title, category, probability, impact, mitigationPlan, ownerName, status, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, orgId, projectId, title, category, probability, impact, mitigationPlan, ownerName, status, isoNow);
    }

    // Atualizações semanais (Semana anterior e Semana atual — deixando proj-test-6 sem atualização na semana atual para demonstrar o detector!)
    const updates = [
      {
        id: 'upd-1-prev',
        projectId: 'proj-test-1',
        period: prevPeriod,
        date: daysAgo(7),
        status: 'Atenção',
        phys: 58,
        fin: 66,
        done: 'Concluída concretagem da casa de comando e lançamento dos eletrodutos primários.',
        next: 'Inspeção de fábrica do transformador e recebimento de ferragens.',
        facts: 'Energização provisória do canteiro liberada sem ocorrências de HSE.',
        diff: 'Pendência de licença de transporte especial na rodovia estadual.',
        crit: 'Desembaraço dos disjuntores 230kV retidos no porto.',
        risks: 'Risco de deslocamento de 15 dias no caminho crítico.',
        actions: 'Aprovar frete rodoviário dedicado e escolta técnica.',
        decisions: 'Autorizar aditivo logístico de R$ 1,35M para evitar multa contratual.',
        byId: 'usr-test-manager',
        byName: 'Carlos Eduardo Mendes',
        pmoComment: 'Acompanhando diariamente o desembaraço aduaneiro.',
        corrReq: 0,
        corrNote: '',
      },
      {
        id: 'upd-1-curr',
        projectId: 'proj-test-1',
        period: currentPeriod,
        date: today,
        status: 'Crítico',
        phys: 64,
        fin: 71,
        done: 'Montagem eletromecânica dos pórticos de entrada concluída em 90%.',
        next: 'Desembarque do transformador principal e testes de isolamento.',
        facts: 'Fornecedor confirmou janela de testes FAT aprovada pela engenharia.',
        diff: 'Atraso de 12 dias na liberação dos disjuntores importados impactando montagem.',
        crit: 'Impacto direto na data de comissionamento se não houver turno extra.',
        risks: 'Estouro de orçamento em R$ 1,35M para recuperação de cronograma.',
        actions: 'Implementar frente dupla de montagem eletromecânica após chegada.',
        decisions: 'Deliberação urgente da Diretoria sobre suplementação orçamentária.',
        byId: 'usr-test-manager',
        byName: 'Carlos Eduardo Mendes',
        pmoComment: 'Escalado para pauta prioritária da Diretoria nesta semana.',
        corrReq: 0,
        corrNote: '',
      },
      {
        id: 'upd-2-curr',
        projectId: 'proj-test-2',
        period: currentPeriod,
        date: today,
        status: 'No prazo',
        phys: 78,
        fin: 74,
        done: 'Instalação completa das bombas dosadoras e tubulações de aço inox.',
        next: 'Pré-comissionamento a frio e calibração de sensores de pH.',
        facts: 'Vistoria preliminar do órgão ambiental sem não conformidades.',
        diff: 'Sem desvios relevantes no período.',
        crit: 'Nenhum ponto crítico aberto.',
        risks: 'Clima chuvoso controlado por cobertura provisória.',
        actions: 'Validar protocolo final de comissionamento com Operações.',
        decisions: 'Nenhuma decisão pendente.',
        byId: 'usr-test-manager',
        byName: 'Carlos Eduardo Mendes',
        pmoComment: 'Desempenho exemplar em prazo e custo.',
        corrReq: 0,
        corrNote: '',
      },
      {
        id: 'upd-3-curr',
        projectId: 'proj-test-3',
        period: currentPeriod,
        date: daysAgo(1),
        status: 'Atrasado',
        phys: 42,
        fin: 56,
        done: 'Terraplanagem da área oeste finalizada e 60% das estacas cravadas.',
        next: 'Início das vigas de rolamento da ponte principal.',
        facts: 'Conclusão do desvio ferroviário provisório sem interrupção de carga.',
        diff: 'Baixa produtividade da empreiteira civil por falta de efetivo qualificado.',
        crit: 'Desvio de 3 semanas na frente de fundações e sobrepreço de aço.',
        risks: 'Necessidade de substituição parcial de subcontratada.',
        actions: 'Notificar formalmente o consórcio construtor e exigir plano de recuperação.',
        decisions: 'Aprovar contratação direta de estrutura metálica de backup.',
        byId: 'usr-test-manager',
        byName: 'Ricardo Nogueira',
        pmoComment: 'Solicitado detalhamento do plano de recuperação com datas semanais.',
        corrReq: 1,
        corrNote: 'Detalhar curva de recuperação de horas-homem da empreiteira até sexta-feira.',
      },
      {
        id: 'upd-4-curr',
        projectId: 'proj-test-4',
        period: currentPeriod,
        date: today,
        status: 'Atenção',
        phys: 58,
        fin: 60,
        done: 'Concluída migração de dados mestres de fornecedores e plano de contas.',
        next: 'Execução do segundo ciclo de testes integrados com folha e fiscal.',
        facts: 'Zero erros críticos na carga simulada de 1,2M de lançamentos.',
        diff: 'Atraso na validação de 4 relatórios regulatórios fiscais.',
        crit: 'Risco de postergação do Go-Live caso a validação fiscal atrase.',
        risks: 'Sobrecarga da equipe contábil no fechamento trimestral.',
        actions: 'Alocar consultor fiscal sênior por 3 semanas.',
        decisions: 'Validar janela de cutover no último fim de semana do mês.',
        byId: 'usr-test-manager',
        byName: 'Camila Vasconcelos',
        pmoComment: '',
        corrReq: 0,
        corrNote: '',
      },
      {
        id: 'upd-5-curr',
        projectId: 'proj-test-5',
        period: currentPeriod,
        date: daysAgo(2),
        status: 'Concluído',
        phys: 100,
        fin: 96,
        done: 'Entrega formal do SOC 24x7 e encerramento do termo de aceite.',
        next: 'Lições aprendidas e transferência para operação assistida.',
        facts: 'Projeto entregue R$ 80 mil abaixo do orçamento aprovado.',
        diff: 'Nenhuma dificuldade.',
        crit: 'Nenhum.',
        risks: 'Encerrados.',
        actions: 'Arquivar documentação final de encerramento.',
        decisions: 'Nenhuma.',
        byId: 'usr-test-admin',
        byName: 'Camila Vasconcelos',
        pmoComment: 'Pronto para encerramento formal.',
        corrReq: 0,
        corrNote: '',
      },
    ];

    for (const u of updates) {
      db.prepare(`
        INSERT INTO weekly_updates (
          id, organizationId, projectId, referencePeriod, referenceDate, status,
          physicalProgress, financialProgress, activitiesDone, nextActivities,
          relevantFacts, difficulties, criticalPointsSummary, risksSummary,
          neededActions, decisionNeeds, updatedById, updatedByName,
          pmoComment, correctionRequested, correctionNote, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        u.id,
        orgId,
        u.projectId,
        u.period,
        u.date,
        u.status,
        u.phys,
        u.fin,
        u.done,
        u.next,
        u.facts,
        u.diff,
        u.crit,
        u.risks,
        u.actions,
        u.decisions,
        u.byId,
        u.byName,
        u.pmoComment,
        u.corrReq,
        u.corrNote,
        isoNow,
      );
    }

    // Resumo Executivo do Período
    db.prepare(`
      INSERT INTO executive_summaries (
        id, organizationId, referencePeriod, mainEvents, keyAdvances, deviations,
        criticalProjectsNote, managementPriorities, boardInterventions, updatedByName, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'exec-curr',
      orgId,
      currentPeriod,
      'Portfólio com 6 projetos monitorados, sendo 2 em situação crítica/atrasada (Subestação Sul 230kV e Terminal Logístico Intermodal) e 1 concluído abaixo do orçamento (SOC & Zero Trust).',
      'Avanço sólido na Adequação Ambiental Planta Norte (78% físico) e sucesso na carga simulada do novo ERP Financeiro com zero falhas críticas.',
      'Pressão de prazo e custo concentrada no desembaraço aduaneiro de equipamentos elétricos (PRJ-001) e baixa produtividade civil na obra portuária (PRJ-003).',
      'Subestação Sul 230kV requer suplementação para turno extra e frete dedicado; Terminal Intermodal exige plano de recuperação formal da empreiteira.',
      '1) Destravar liberação alfandegária de disjuntores 230kV; 2) Concluir plano de recuperação civil do Terminal; 3) Aprovar janela de cutover do ERP.',
      'Necessária deliberação da Diretoria até sexta-feira para suplementação logística de R$ 1,35M no PRJ-001 e contratação direta de estruturas metálicas no PRJ-003.',
      'Helena Costa (PMO Admin)',
      isoNow,
    );

    // Pontos Críticos
    const criticalPoints = [
      [
        'cp-1',
        'proj-test-1',
        'unit-test-1',
        'Suprimentos',
        'Disjuntores 230kV retidos em canal vermelho aduaneiro há 12 dias.',
        'Atraso potencial de 18 dias na energização da subestação e risco de multa regulatória.',
        'Carlos Eduardo Mendes',
        daysAgo(10),
        daysAhead(4),
        'Acionamento de despacho prioritário e contratação de transporte rodoviário expresso com escolta.',
        'Escalado',
      ],
      [
        'cp-2',
        'proj-test-3',
        'unit-test-2',
        'Execução',
        'Produtividade da empreiteira civil 35% abaixo da curva planejada nas fundações.',
        'Desvio acumulado de 3 semanas na montagem da ponte rolante.',
        'Ricardo Nogueira',
        daysAgo(6),
        daysAhead(5),
        'Notificação contratual emitida; exigida mobilização de segunda equipe de bate-estacas.',
        'Em mitigação',
      ],
      [
        'cp-3',
        'proj-test-4',
        'unit-test-3',
        'Prazo',
        'Pendência na homologação de 4 relatórios regulatórios fiscais (SPED/ECD).',
        'Pode impedir o cutover na janela planejada de fechamento mensal.',
        'Camila Vasconcelos',
        daysAgo(4),
        daysAhead(7),
        'Alocação de especialista tributário externo em regime de força-tarefa.',
        'Aberto',
      ],
    ] as const;

    for (const [id, projectId, unitId, category, description, impact, resp, idDate, deadline, containment, status] of criticalPoints) {
      db.prepare(`
        INSERT INTO critical_points (
          id, organizationId, projectId, unitId, category, description, impact,
          responsibleName, identifiedDate, resolutionDeadline, containmentAction, status, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, orgId, projectId, unitId, category, description, impact, resp, idDate, deadline, containment, status, isoNow, isoNow);
    }

    // Plano de Ação (inclui ações vencidas para teste automático)
    const actions = [
      ['act-1', 'ACT-001', 'Protocolar pedido de liberação prioritária junto à Receita Federal e contratar escolta rodoviária.', 'proj-test-1', 'unit-test-1', 'usr-test-manager', 'Carlos Eduardo Mendes', 'Crítica', daysAgo(12), daysAgo(2), 'Em andamento', 60, 'Documentação protocolada; aguardando conferência física.', 'Protocolo #RF-99412'],
      ['act-2', 'ACT-002', 'Emitir notificação formal de recuperação de cronograma para a Construtora Delta.', 'proj-test-3', 'unit-test-2', 'usr-test-manager', 'Ricardo Nogueira', 'Alta', daysAgo(9), daysAgo(1), 'Não iniciada', 20, 'Minuta jurídica revisada.', ''],
      ['act-3', 'ACT-003', 'Validar scripts de migração fiscal do segundo ciclo de testes UAT.', 'proj-test-4', 'unit-test-3', 'usr-test-manager', 'Camila Vasconcelos', 'Alta', daysAgo(5), daysAhead(4), 'Em andamento', 75, '3 de 4 relatórios validados.', 'Relatório UAT-02'],
      ['act-4', 'ACT-004', 'Finalizar dossiê de inspeção ambiental pré-comissionamento.', 'proj-test-2', 'unit-test-1', 'usr-test-manager', 'Carlos Eduardo Mendes', 'Média', daysAgo(15), daysAgo(3), 'Concluída', 100, 'Aprovado sem ressalvas pela auditoria interna.', 'Laudo #AMB-2026-08'],
    ] as const;

    for (const [id, code, desc, projectId, unitId, respId, respName, priority, openDate, dueDate, status, pct, comments, evidence] of actions) {
      db.prepare(`
        INSERT INTO action_plans (
          id, organizationId, code, description, projectId, unitId, responsibleId, responsibleName,
          priority, openDate, dueDate, status, completionPct, comments, evidence, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, orgId, code, desc, projectId, unitId, respId, respName, priority, openDate, dueDate, status, pct, comments, evidence, isoNow, isoNow);
    }

    // Decisões da Diretoria
    const decisions = [
      [
        'dec-1',
        'proj-test-1',
        'Aprovar suplementação de R$ 1.350.000 para frete dedicado e segundo turno de montagem eletromecânica.',
        'Recuperar 12 dias perdidos no desembaraço aduaneiro e evitar multa contratual da ANEEL.',
        'Multa diária de R$ 180 mil após a data marco regulatória e atraso de 3 semanas na entrada em operação.',
        'Carlos Eduardo Mendes',
        daysAgo(3),
        daysAhead(2),
        'Roberto Almeida (Diretoria)',
        '',
        '',
        'Pendente',
      ],
      [
        'dec-2',
        'proj-test-3',
        'Autorizar contratação direta de lote de estruturas metálicas com fornecedor secundário (USD 170 mil).',
        'Eliminar dependência da empreiteira atual que apresenta gargalo de fabricação.',
        'Paralisação da montagem das docas automatizadas no próximo mês.',
        'Ricardo Nogueira',
        daysAgo(4),
        daysAhead(3),
        'Roberto Almeida (Diretoria)',
        '',
        '',
        'Pendente',
      ],
      [
        'dec-3',
        'proj-test-4',
        'Aprovar janela de virada (Cutover) do ERP Financeiro no último fim de semana do mês.',
        'Equipes de TI e Contabilidade alinhadas com menor impacto operacional.',
        'Postergação da entrada em produção para o próximo trimestre fiscal.',
        'Camila Vasconcelos',
        daysAgo(8),
        daysAgo(2),
        'Roberto Almeida (Diretoria)',
        'Aprovada janela oficial com contingência de rollback de 12 horas.',
        daysAgo(2),
        'Aprovada',
      ],
    ] as const;

    for (const [id, projectId, desc, just, impact, reqName, reqDate, deadline, decider, taken, decDate, status] of decisions) {
      db.prepare(`
        INSERT INTO board_decisions (
          id, organizationId, projectId, description, justification, nonDecisionImpact,
          requesterName, requestDate, deliberationDeadline, deciderName, decisionTaken,
          decisionDate, status, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, orgId, projectId, desc, just, impact, reqName, reqDate, deadline, decider, taken, decDate, status, isoNow, isoNow);
    }

    // Auditoria inicial
    db.prepare(`
      INSERT INTO audit_logs (
        id, organizationId, userId, userName, userRole, actionType, entityType, entityId, entityLabel, details, previousValue, newValue, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'aud-init-1',
      orgId,
      'usr-test-admin',
      'Helena Costa (PMO Admin)',
      'ADMINISTRATIVO',
      'SYSTEM_INIT',
      'Organization',
      orgId,
      'Horizonte Infraestrutura & Energia (Sandbox TEST)',
      'Ambiente demonstrativo TEST inicializado com portfólio completo para validação funcional.',
      '',
      '6 projetos, 2 programas, 3 unidades',
      isoNow,
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
