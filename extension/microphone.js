const button = document.getElementById('grant');
const status = document.getElementById('permission-status');

button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach((track) => track.stop());
    status.textContent = 'Microfone autorizado. Volte à reunião e abra o painel da Vendrix.';
  } catch (error) {
    status.textContent = error.name === 'NotFoundError'
      ? 'Nenhum microfone foi encontrado. Conecte um dispositivo e tente novamente.'
      : 'O Chrome bloqueou o microfone. Confira as permissões do navegador e do sistema.';
    button.disabled = false;
  }
});
