# OSK Orçamentos Lite

Aplicação 100% estática para criar, gerenciar e gerar orçamentos diretamente no navegador.

## Publicação

Envie todos os arquivos desta pasta para a raiz do GitHub Pages, Cloudflare Pages ou qualquer hospedagem estática. O arquivo inicial é `index.html`.

No GitHub Pages:

1. crie um repositório;
2. envie o conteúdo desta pasta para a raiz;
3. abra **Settings → Pages**;
4. escolha **Deploy from a branch**, a branch `main` e a pasta `/ (root)`;
5. aguarde o endereço público ser gerado.

No Cloudflare Pages:

1. conecte o repositório;
2. selecione **Static HTML**;
3. deixe o comando de build vazio;
4. use `/` como diretório de saída.

## Armazenamento e segurança

- Orçamentos, itens, imagens e configurações ficam no IndexedDB do navegador.
- O sistema não possui servidor, login ou sincronização entre dispositivos.
- Limpar os dados do navegador remove os registros locais.
- Use **Backup e restauração → Exportar backup completo** regularmente.
- Para levar os dados a outro aparelho, exporte o arquivo JSON e importe-o no novo navegador.

## PDF

O PDF é preparado localmente. Ao clicar em **Baixar PDF**, escolha **Salvar como PDF** na janela de impressão. O nome sugerido usa o número do orçamento.

O documento utiliza páginas A4 controladas pelo sistema, cabeçalho apenas na primeira página, rodapé numerado e assinatura posicionada na parte inferior da última página.

## Imagens e medidas

- São aceitos PNG, JPG, JPEG e WEBP.
- No computador, passe o mouse sobre a área de imagem e use `Ctrl + V` para colar um print.
- Os itens podem usar medidas em texto livre ou largura × altura com cálculo pelo valor do m².

## PWA e uso offline

Depois do primeiro acesso por HTTPS, o navegador poderá oferecer a instalação do aplicativo. Os arquivos essenciais ficam disponíveis offline; os dados continuam restritos ao navegador instalado.
