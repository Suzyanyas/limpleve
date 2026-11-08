// Formata um valor em reais no padrão brasileiro: R$ 1.234,56
export const formatBRL = (valor) =>
  `R$ ${(parseFloat(valor) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
