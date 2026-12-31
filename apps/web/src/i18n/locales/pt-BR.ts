import { appPtBR } from "./app";
import { activityPtBR } from "./frontends/activity";
import { workspaceNoticePtBR } from "./frontends/workspaceNotice";
import { updateNoticePtBR } from "./frontends/updateNotice";
import { communityPtBR } from "./frontends/community";
import { suggestionPtBR } from "./frontends/suggestion";
import { authPtBR } from "./frontends/auth";
import { settingsPtBR } from "./frontends/settings";
import { libraryPublishPtBR } from "./frontends/libraryPublish";
import { returnBarPtBR } from "./frontends/returnBar";
import { libraryUpdatePtBR } from "./frontends/libraryUpdate";
import { libraryMovePtBR } from "./frontends/libraryMove";
import { libraryLoadPtBR } from "./frontends/libraryLoad";
import { librariesPanelPtBR } from "./frontends/librariesPanel";
import { historyPanelPtBR } from "./frontends/historyPanel";
import { designSystemPtBR } from "./frontends/designSystem";
import { teamPtBR } from "./frontends/team";
import { agentsPtBR } from "./frontends/agents";
import { connectAgentPtBR } from "./frontends/connectAgent";
import { pinsPtBR } from "./frontends/pins";
import { chatPtBR } from "./frontends/chat";
import { verifyReportPtBR } from "./frontends/verifyReport";
import { animationTimelinePtBR } from "./frontends/animationTimeline";
import { presentPlayerPtBR } from "./frontends/presentPlayer";
import type { Translation } from "../resources";
import { zoomBarPtBR } from "./frontends/zoomBar";
import { toolbarPtBR } from "./frontends/toolbar";
import { layersPanelPtBR } from "./frontends/layersPanel";
import { leftPanelSearchPtBR } from "./frontends/leftPanelSearch";
import { editorHeaderPtBR } from "./frontends/editorHeader";
import { fileTabsPtBR } from "./frontends/fileTabs";
import { fontImportPtBR } from "./frontends/fontImport";
import { fontPickerPtBR } from "./frontends/fontPicker";
import { propertiesPanelPtBR } from "./frontends/propertiesPanel";
import { overviewPtBR } from "./frontends/overview";
import { importDialogPtBR } from "./frontends/importDialog";
import { liveDataPtBR } from "./frontends/liveData";
import { codeComponentsPtBR } from "./frontends/codeComponents";
import { scriptPanePtBR } from "./frontends/scriptPane";
import { exportDialogPtBR } from "./frontends/exportDialog";
import { canvasErrorPtBR } from "./frontends/canvasError";
import { canvasPtBR } from "./frontends/canvas";
import { pixelEditorPtBR } from "./frontends/pixelEditor";
import { desktopChromePtBR } from "./frontends/desktopChrome";

export const ptBR: Translation = {
  app: appPtBR,
  home: {
    title: "Paprika",
    tagline: "Uma ferramenta de design em que seus agentes de IA desenham.",
    start: "Começar",
  },
  common: {
    working: "Processando",
  },
  notifications: {
    label: "Notificações",
    close: "Fechar notificação",
  },
  notFound: {
    title: "Página não encontrada",
    home: "Voltar ao início",
  },
  theme: {
    label: "Tema",
    system: "Sistema",
    light: "Claro",
    dark: "Escuro",
  },
  language: {
    label: "Idioma",
    en: "English",
    "pt-BR": "Português (Brasil)",
  },
  frontends: {
    fontImport: fontImportPtBR,
    liveData: liveDataPtBR,
    codeComponents: codeComponentsPtBR,
    scriptPane: scriptPanePtBR,
    fontPicker: fontPickerPtBR,
    propertiesPanel: propertiesPanelPtBR,
    agents: agentsPtBR,
    connectAgent: connectAgentPtBR,
    leftPanelSearch: leftPanelSearchPtBR,
    pins: pinsPtBR,
    chat: chatPtBR,
    verifyReport: verifyReportPtBR,
    animationTimeline: animationTimelinePtBR,
    presentPlayer: presentPlayerPtBR,
    team: teamPtBR,
    historyPanel: historyPanelPtBR,
    designSystem: designSystemPtBR,
    workspaceNotice: workspaceNoticePtBR,
    updateNotice: updateNoticePtBR,
    community: communityPtBR,
    suggestion: suggestionPtBR,
    auth: authPtBR,
    settings: settingsPtBR,
    libraryPublish: libraryPublishPtBR,
    returnBar: returnBarPtBR,
    libraryUpdate: libraryUpdatePtBR,
    libraryMove: libraryMovePtBR,
    libraryLoad: libraryLoadPtBR,
    librariesPanel: librariesPanelPtBR,
    activity: activityPtBR,
    editorLayout: {
      left: {
        region: "Painel de camadas",
        resize: "Redimensionar painel de camadas",
        show: "Mostrar painel de camadas",
        hide: "Esconder painel de camadas",
      },
      right: {
        region: "Painel de propriedades",
        resize: "Redimensionar painel de propriedades",
        show: "Mostrar painel de propriedades",
        hide: "Esconder painel de propriedades",
      },
    },
    pagesPanel: {
      title: "Páginas",
      designSystem: "Design system",
      newPage: "Nova página",
      pageList: "Páginas",
      empty: "Nenhuma página ainda.",
      renamePage: "Nome da página",
      menuLabel: "Ações da página",
      rename: "Renomear",
      moveUp: "Mover para cima",
      moveDown: "Mover para baixo",
      copyLink: "Copiar link da página",
      moveToLibrary: "Mover para biblioteca nova…",
      deletePage: "Excluir página {{name}}",
      agentsOnPage_one: "{{count}} agente ativo nesta página",
      loadingPage: "Carregando a página {{name}}",
      agentsOnPage_other: "{{count}} agentes ativos nesta página",
      deleteTitle: "Excluir a página “{{name}}”?",
      deleteDescription: "A página e tudo o que está nela serão removidos.",
      deleteConfirm: "Excluir página",
      deleteCancel: "Cancelar",
    },
    editorHeader: editorHeaderPtBR,
    fileTabs: fileTabsPtBR,
    layersPanel: layersPanelPtBR,
    toolbar: toolbarPtBR,
    zoomBar: zoomBarPtBR,
    importDialog: importDialogPtBR,
    exportDialog: exportDialogPtBR,
    canvasError: canvasErrorPtBR,
    canvas: canvasPtBR,
    pixelEditor: pixelEditorPtBR,
    desktopChrome: desktopChromePtBR,
    overview: overviewPtBR,
  },
};
