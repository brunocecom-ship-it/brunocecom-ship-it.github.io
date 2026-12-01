// Versão de demonstração: sem servidor, o login fica desativado.
(function () {
  const aviso = () => { throw new Error("Esta é a versão de demonstração. Na versão completa, cada cliente tem login próprio, alertas por e-mail e relatórios guardados na conta."); };
  window.LHAuth = {
    login: async () => aviso(), signup: async () => aviso(), logout: async () => {},
    getUser: async () => null, handleAuthCallback: async () => null,
    requestPasswordRecovery: async () => aviso(), recoverPassword: async () => aviso(), acceptInvite: async () => aviso(),
    updateUser: async () => aviso(), refreshSession: async () => false, onAuthChange: () => () => {}, getSettings: async () => ({}),
  };
  window.dispatchEvent(new Event("lhauth-pronto"));
})();
