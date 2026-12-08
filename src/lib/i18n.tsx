import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Language = 'pt' | 'en';

const STORAGE_KEY = 'activepmo_lang';

const ENUM_TRANSLATIONS_EN: Record<string, string> = {
  // Roles
  ADMINISTRATIVO: 'Administrator',
  'USUÁRIO': 'User / PM',
  VISUALIZADOR: 'Viewer / Board',

  // Project & Program statuses
  'Não iniciado': 'Not Started',
  'No prazo': 'On Track',
  'Atenção': 'Attention',
  'Crítico': 'Critical',
  Atrasado: 'Delayed',
  'Concluído': 'Completed',
  Suspenso: 'On Hold',
  Planejado: 'Planned',
  'Em andamento': 'In Progress',

  // Action statuses
  'Não iniciada': 'Not Started',
  Vencida: 'Overdue',
  'Concluída': 'Completed',
  Cancelada: 'Cancelled',
  Atrasada: 'Delayed',

  // Decision statuses
  Pendente: 'Pending',
  Aprovada: 'Approved',
  Rejeitada: 'Rejected',

  // Critical point statuses
  Aberto: 'Open',
  'Em mitigação': 'Mitigating',
  Escalado: 'Escalated',
  Resolvido: 'Resolved',

  // Unit & User statuses
  Ativa: 'Active',
  Inativa: 'Inactive',
  Ativo: 'Active',
  Inativo: 'Inactive',

  // Priorities & Risks
  Baixa: 'Low',
  Baixo: 'Low',
  'Média': 'Medium',
  'Médio': 'Medium',
  Alta: 'High',
  Alto: 'High',
  'Crítica': 'Critical',
  Monitorado: 'Monitored',
  Mitigado: 'Mitigated',
  Materializado: 'Materialized',

  // Critical Categories
  Prazo: 'Schedule',
  Escopo: 'Scope',
  Custo: 'Cost',
  'Contratação': 'Procurement / Contracting',
  Engenharia: 'Engineering',
  Suprimentos: 'Supply Chain',
  'Execução': 'Execution',
  HSE: 'HSE',
  'Operação': 'Operations',
  Qualidade: 'Quality',
  Dependência: 'Dependency',
  'Dependência externa': 'External Dependency',
  Recurso: 'Resource',
  Recursos: 'Resources',
  'Comunicação': 'Communication',
  'Jurídico/Compliance': 'Legal / Compliance',
  Segurança: 'Safety / Security',
  Técnico: 'Technical',
  Fornecedor: 'Vendor',
  Outros: 'Other',

  // Financial sources
  Manual: 'Manual',
  'Importação Excel': 'Excel Import',
  Inicial: 'Initial',

  // Governance / Project Phases
  'Iniciação': 'Initiation',
  Planejamento: 'Planning',
  Monitoramento: 'Monitoring',
  Encerramento: 'Closing',

  // FX / Sandbox labels
  'Mercado em Tempo Real': 'Live Market FX',
  'PMO Sandbox': 'PMO Sandbox',

  // Governance / Access statuses
  PENDING: 'Pending',
  ACTIVE: 'Active',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
  NEW_ORG_FIRST_ACCESS: 'New Organization / First Access',
  JOIN_EXISTING_ORG: 'Access Request',
};

const ENUM_TRANSLATIONS_PT: Record<string, string> = {
  PENDING: 'Pendente',
  ACTIVE: 'Ativo',
  APPROVED: 'Aprovado',
  REJECTED: 'Rejeitado',
  SUSPENDED: 'Suspenso',
  CANCELLED: 'Cancelado',
  NEW_ORG_FIRST_ACCESS: 'Nova Organização / Primeiro Acesso',
  JOIN_EXISTING_ORG: 'Solicitação de Acesso',
};

export function translateEnum(val: string | null | undefined, lang: Language): string {
  if (!val) return '—';
  if (lang === 'pt') return ENUM_TRANSLATIONS_PT[val] ?? val;
  return ENUM_TRANSLATIONS_EN[val] ?? val;
}

interface LanguageContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  toggleLang: () => void;
  tr: (pt: string, en: string) => string;
  trEnum: (val: string | null | undefined) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'pt',
  setLang: () => {},
  toggleLang: () => {},
  tr: (pt) => pt,
  trEnum: (val) => val || '',
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'pt') return saved;
    } catch {
      // ignore storage errors
    }
    return 'pt';
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    document.documentElement.lang = lang === 'en' ? 'en' : 'pt-BR';
    document.title =
      lang === 'en'
        ? 'ActivePMO — Executive Project Portfolio Management'
        : 'ActivePMO — Gestão Executiva de Portfólio de Projetos';
  }, [lang]);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === 'pt' ? 'en' : 'pt'));
  }, []);

  const tr = useCallback((pt: string, en: string) => (lang === 'en' ? en : pt), [lang]);

  const trEnum = useCallback(
    (val: string | null | undefined) => translateEnum(val, lang),
    [lang],
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, tr, trEnum }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
