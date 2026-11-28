import { supabase } from '../supabaseClient';

// O Supabase corta qualquer select em 1000 linhas; busca página por página até a última.
// buildQuery deve devolver uma query nova a cada chamada, ordenada com desempate único (ex.: .order('id')).
const PAGE_SIZE = 1000;
const fetchAllRows = async (buildQuery) => {
  const rows = [];
  const seen = new Set();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    // Uma inserção entre páginas desloca o offset; ignora a linha repetida
    (data || []).forEach(r => {
      if (r.id == null || !seen.has(r.id)) { seen.add(r.id); rows.push(r); }
    });
    if (!data || data.length < PAGE_SIZE) return rows;
  }
};

// ============================================
// CLIENTES
// ============================================

export const getAllCustomers = async () => {
  try {
    return await fetchAllRows(() => supabase
      .from('customers')
      .select('*')
      .order('name', { ascending: true })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar clientes:', error);
    return [];
  }
};

export const getCustomerByCode = async (code) => {
  try {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('code', code)
      .single();
    
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar cliente:', error);
    return null;
  }
};

export const createCustomer = async (customerData) => {
  try {
    const { data, error } = await supabase
      .from('customers')
      .insert([customerData])
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao criar cliente:', error);
    return { success: false, error };
  }
};

export const updateCustomer = async (id, customerData) => {
  try {
    const { data, error } = await supabase
      .from('customers')
      .update(customerData)
      .eq('id', id)
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao atualizar cliente:', error);
    return { success: false, error };
  }
};

export const deleteCustomer = async (id) => {
  try {
    const { error } = await supabase
      .from('customers')
      .delete()
      .eq('id', id);
    
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao deletar cliente:', error);
    return { success: false, error };
  }
};

const CUSTOMER_SEARCH_COLUMNS = 'id, name, code, whatsapp, phone, address';

// Cliente genérico do balcão, identificado só pelo id (nomes parecidos são clientes normais).
// O app só lê, nunca cria.
export const GENERIC_CUSTOMER_ID = '178c8ee1-3814-4adf-bf72-cec556e23fcc';
export const isGenericCustomer = (customer) => customer?.id === GENERIC_CUSTOMER_ID;

export const getGenericCustomer = async () => {
  try {
    const { data, error } = await supabase
      .from('customers')
      .select(CUSTOMER_SEARCH_COLUMNS)
      .eq('id', GENERIC_CUSTOMER_ID)
      .maybeSingle();
    if (error) throw error;
    return { success: true, data };
  } catch (error) {
    console.error('Erro ao carregar o cliente Geral:', error);
    return { success: false, error, data: null };
  }
};

export const normalizeCustomerName = (s) =>
  (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();

// Só dígitos, sem DDI 55 (só quando sobra número com DDD: DDD 55 existe) e sem zero à esquerda
export const normalizePhoneDigits = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  return d.replace(/^0+/, '');
};

// Remove caracteres que quebram o .or() do PostgREST ou viram curinga
const searchWords = (term) =>
  (term || '').replace(/[,.()"\\%_*:]/g, ' ').trim().split(/\s+/).filter(Boolean);

// Palavras viram %a%b%
const toIlikePattern = (term) => {
  const words = searchWords(term);
  return words.length ? `%${words.join('%')}%` : '';
};

// Dígitos em ordem com qualquer separador entre eles: acha 88-993637874, (88) 99363-7874...
// Entre aspas no .or() para o PostgREST não interpretar * ou [ ] (ex.: "8[^0-9]*8[^0-9]*9")
const phoneRegexFilters = (digits) => {
  const re = digits.split('').join('[^0-9]*');
  return [`whatsapp.imatch."${re}"`, `phone.imatch."${re}"`];
};

const samePhone = (a, b) =>
  !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 8 && (a.endsWith(b) || b.endsWith(a))));

// Busca sem acento e por dígitos do telefone (sql/002); sem a função no banco, cai na busca ilike
let searchRpcFallbackWarned = false;
const warnSearchRpcFallback = (error) => {
  if (searchRpcFallbackWarned) return;
  searchRpcFallbackWarned = true;
  console.warn('Função search_customers (sql/002) não encontrada; usando busca ilike.', error);
};

export const searchCustomers = async (term, limit = 20) => {
  const { data, error } = await supabase.rpc('search_customers', { p_term: term, p_limit: limit });
  if (!error) return { success: true, data: data || [] };
  if (!isMissingRpc(error)) {
    console.error('Erro ao buscar clientes:', error);
    return { success: false, error, data: [] };
  }
  warnSearchRpcFallback(error);
  return searchCustomersIlike(term, limit);
};

const searchCustomersIlike = async (term, limit) => {
  try {
    const filters = [];
    const pattern = toIlikePattern(term);
    if (pattern) filters.push(`name.ilike.${pattern}`, `code.ilike.${pattern}`);
    const digits = normalizePhoneDigits(term);
    if (digits.length >= 4) filters.push(...phoneRegexFilters(digits));
    if (!filters.length) return { success: true, data: [] };
    const { data, error } = await supabase
      .from('customers')
      .select(CUSTOMER_SEARCH_COLUMNS)
      .or(filters.join(','))
      .order('name', { ascending: true })
      .limit(limit);
    if (error) throw error;
    return { success: true, data: data || [] };
  } catch (error) {
    console.error('Erro ao buscar clientes:', error);
    return { success: false, error, data: [] };
  }
};

export const findPossibleDuplicateCustomers = async ({ name, whatsapp }) => {
  try {
    let candidates = [];
    const filters = [];
    const words = searchWords(name);
    if (words.length) {
      // Mesmo filtro de antes: pega o nome igual mesmo se a busca sem acento passar de 50 resultados
      filters.push(`name.ilike.${words.join('%')}`);
      // Candidatos sem acento (Joao x João); sem a função no banco, fica só o filtro acima
      const { data, error } = await supabase.rpc('search_customers', { p_term: name, p_limit: 50 });
      if (!error) candidates = data || [];
      else if (isMissingRpc(error)) warnSearchRpcFallback(error);
      else throw error;
    }
    const digits = normalizePhoneDigits(whatsapp);
    if (digits.length >= 8) filters.push(...phoneRegexFilters(digits.slice(-8)));
    if (filters.length) {
      const { data, error } = await supabase
        .from('customers')
        .select(CUSTOMER_SEARCH_COLUMNS)
        .or(filters.join(','))
        .limit(50);
      if (error) throw error;
      candidates = candidates.concat(data || []);
    }
    const unique = [...new Map(candidates.map(c => [c.id, c])).values()];
    const key = normalizeCustomerName(name);
    const matches = unique.filter(c =>
      (key && normalizeCustomerName(c.name) === key) ||
      (digits.length >= 8 && [c.whatsapp, c.phone].some(p => samePhone(digits, normalizePhoneDigits(p))))
    );
    return { success: true, data: matches };
  } catch (error) {
    console.error('Erro ao verificar clientes duplicados:', error);
    return { success: false, error };
  }
};

// Preenche só campos vazios: o filtro está no UPDATE, nunca sobrescreve
export const fillEmptyCustomerFields = async (id, { whatsapp, address }) => {
  try {
    const fields = { whatsapp: (whatsapp || '').trim(), address: (address || '').trim() };
    for (const [col, value] of Object.entries(fields)) {
      if (!value) continue;
      const { error } = await supabase
        .from('customers')
        .update({ [col]: value })
        .eq('id', id)
        .or(`${col}.is.null,${col}.eq.`);
      if (error) throw error;
    }
    return { success: true };
  } catch (error) {
    console.error('Erro ao completar cadastro do cliente:', error);
    return { success: false, error };
  }
};

// ============================================
// ORÇAMENTOS
// ============================================

export const getAllBudgets = async () => {
  try {
    return await fetchAllRows(() => supabase
      .from('budgets')
      .select(`
        *,
        budget_items (
          id,
          product_id,
          product_name,
          quantity,
          unit_price,
          total_price
        )
      `)
      .order('created_at', { ascending: false })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar orçamentos:', error);
    return [];
  }
};

export const getBudgetById = async (id) => {
  try {
    const { data, error } = await supabase
      .from('budgets')
      .select(`
        *,
        budget_items (
          id,
          product_id,
          product_name,
          quantity,
          unit_price,
          total_price
        ),
        customers (
          id,
          name,
          code,
          whatsapp,
          phone,
          address
        )
      `)
      .eq('id', id)
      .single();
    
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar orçamento:', error);
    return null;
  }
};

export const createBudget = async (budgetData, items) => {
  try {
    // Criar o orçamento
    const { data: budget, error: budgetError } = await supabase
      .from('budgets')
      .insert([budgetData])
      .select()
      .single();
    
    if (budgetError) throw budgetError;

    // Adicionar os itens do orçamento
    if (items && items.length > 0) {
      const itemsToInsert = items.map(item => ({
        ...item,
        budget_id: budget.id
      }));

      const { error: itemsError } = await supabase
        .from('budget_items')
        .insert(itemsToInsert);
      
      if (itemsError) throw itemsError;
    }

    return { success: true, data: budget };
  } catch (error) {
    console.error('Erro ao criar orçamento:', error);
    return { success: false, error };
  }
};


export const deleteBudget = async (id) => {
  try {
    const { error } = await supabase
      .from('budgets')
      .delete()
      .eq('id', id);
    
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao deletar orçamento:', error);
    return { success: false, error };
  }
};

// ============================================
// ITENS DO ORÇAMENTO
// ============================================

export const addBudgetItem = async (itemData) => {
  try {
    const { data, error } = await supabase
      .from('budget_items')
      .insert([itemData])
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao adicionar item ao orçamento:', error);
    return { success: false, error };
  }
};

export const updateBudgetItem = async (id, itemData) => {
  try {
    const { data, error } = await supabase
      .from('budget_items')
      .update(itemData)
      .eq('id', id)
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao atualizar item do orçamento:', error);
    return { success: false, error };
  }
};

export const deleteBudgetItem = async (id) => {
  try {
    const { error } = await supabase
      .from('budget_items')
      .delete()
      .eq('id', id);
    
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao deletar item do orçamento:', error);
    return { success: false, error };
  }
};

// ============================================
// ROTAS DE ENTREGA
// ============================================

export const getAllDeliveryRoutes = async () => {
  try {
    return await fetchAllRows(() => supabase
      .from('delivery_routes')
      .select(`
        *,
        budgets (
          id,
          total,
          payment_method,
          payment_status,
          entrada_valor,
          delivery_address,
          sale_type,
          budget_items (
            product_name,
            quantity,
            unit_price,
            total_price
          ),
          customers (
            whatsapp
          )
        )
      `)
      .order('created_at', { ascending: false })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar rotas de entrega:', error);
    return [];
  }
};

export const getDeliveryRoutesByDate = async (date) => {
  try {
    const start = `${date}T00:00:00-03:00`;
    const end   = `${date}T23:59:59.999-03:00`;

    const { data, error } = await supabase
      .from('delivery_routes')
      .select(`
        *,
        budgets (
          id,
          total,
          payment_method,
          payment_status,
          entrada_valor,
          delivery_address,
          budget_items (
            product_name,
            quantity,
            unit_price,
            total_price
          ),
          customers (
            whatsapp
          )
        )
      `)
      .gte('created_at', start)
      .lte('created_at', end)
      .order('created_at', { ascending: true });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar rotas por data:', error);
    return [];
  }
};

export const createDeliveryRoute = async (routeData) => {
  try {
    const { data, error } = await supabase
      .from('delivery_routes')
      .insert([routeData])
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao criar rota de entrega:', error);
    return { success: false, error };
  }
};

export const updateDeliveryRouteStatus = async (id, status) => {
  try {
    const updateData = { status };
    if (status === 'delivered') {
      updateData.delivered_at = new Date().toISOString();
    }

    const { data, error } = await supabase
      .from('delivery_routes')
      .update(updateData)
      .eq('id', id)
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao atualizar status da rota:', error);
    return { success: false, error };
  }
};

export const updateDeliveryRoute = async (id, routeData) => {
  try {
    const { data, error } = await supabase
      .from('delivery_routes')
      .update(routeData)
      .eq('id', id)
      .select();
    
    if (error) throw error;
    return { success: true, data: data[0] };
  } catch (error) {
    console.error('Erro ao atualizar rota:', error);
    return { success: false, error };
  }
};

export const deleteDeliveryRoute = async (id) => {
  try {
    const { error } = await supabase
      .from('delivery_routes')
      .delete()
      .eq('id', id);

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao deletar rota:', error);
    return { success: false, error };
  }
};

export const updateBudget = async (budgetId, budgetData, items) => {
  try {
    const { error: budgetError } = await supabase
      .from('budgets')
      .update(budgetData)
      .eq('id', budgetId);

    if (budgetError) throw budgetError;

    // Apaga itens antigos e insere os novos
    const { error: deleteError } = await supabase
      .from('budget_items')
      .delete()
      .eq('budget_id', budgetId);

    if (deleteError) throw deleteError;

    const itemsToInsert = items.map(item => ({ ...item, budget_id: budgetId }));
    const { error: itemsError } = await supabase
      .from('budget_items')
      .insert(itemsToInsert);

    if (itemsError) throw itemsError;

    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar orçamento:', error);
    return { success: false, error };
  }
};

export const updateBudgetStatus = async (budgetId, status) => {
  try {
    const { error } = await supabase
      .from('budgets')
      .update({ status })
      .eq('id', budgetId);

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar status do orçamento:', error);
    return { success: false, error };
  }
};

export const updateBudgetPaymentStatus = async (budgetId, paymentStatus) => {
  try {
    const { error } = await supabase
      .from('budgets')
      .update({ payment_status: paymentStatus })
      .eq('id', budgetId);

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar payment_status do orçamento:', error);
    return { success: false, error };
  }
};

export const updateBudgetManterOrcamento = async (budgetId, manterOrcamento) => {
  try {
    const { error } = await supabase
      .from('budgets')
      .update({ manter_orcamento: manterOrcamento })
      .eq('id', budgetId);

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar manter_orcamento do orçamento:', error);
    return { success: false, error };
  }
};

// ============================================
// HISTÓRICO DIÁRIO (para o dashboard)
// ============================================

// Extrai a chave 'YYYY-MM-DD' de uma data no calendário de São Paulo, independente
// do fuso horário configurado no navegador/sistema de quem está com o painel aberto.
const spDateKey = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(date);

export const ceFortaleza = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Fortaleza',
  year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);

// Soma n dias a uma chave 'YYYY-MM-DD' (aritmética de calendário pura, sem depender do fuso do navegador).
// Usa meio-dia UTC para que nenhuma virada de dia afete o resultado.
export const shiftDateKey = (key, n) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

export const getDailyHistory = async (days = 30) => {
  try {
    // Dia da venda = dia de criação (created_at) no calendário de Fortaleza.
    // A mesma chave seleciona as linhas e agrupa os dias; editar/confirmar/entregar um orçamento
    // mexe em updated_at (trigger), mas nunca muda o dia em que a venda aparece aqui.
    const since = `${shiftDateKey(ceFortaleza(new Date()), -(days - 1))}T00:00:00-03:00`;

    const data = await fetchAllRows(() => supabase
      .from('budgets')
      .select(`
        id, customer_name, total, status, sale_type, payment_status, payment_method, entrada_valor, created_at,
        budget_items(product_name, quantity, total_price)
      `)
      .neq('status', 'draft') // rascunho não é venda: nem conta nem aparece na lista do dia
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id'));

    const grouped = {};
    (data || []).forEach(b => {
      const key = ceFortaleza(new Date(b.created_at));

      if (!grouped[key]) grouped[key] = { date: key, budgets: [], count: 0, totalVendido: 0, aReceber: 0, cancelled: 0 };
      grouped[key].budgets.push(b);

      if (b.status === 'cancelled') {
        grouped[key].cancelled++;
        return;
      }

      // totalVendido: soma de total de todo orçamento não cancelado, qualquer payment_status.
      // aReceber: total dos a_receber + restante (total - entrada) dos parcial; mesma regra de pendingTotal.
      const total = parseFloat(b.total || 0);
      grouped[key].count++;
      grouped[key].totalVendido += total;
      if (b.payment_status === 'a_receber') {
        grouped[key].aReceber += total;
      } else if (b.payment_status === 'parcial') {
        grouped[key].aReceber += Math.max(0, total - parseFloat(b.entrada_valor || 0));
      }
    });

    return Object.values(grouped).sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    console.error('Erro ao buscar histórico diário:', error);
    return [];
  }
};

// ============================================
// RELATÓRIO DE VENDAS POR FORMA DE PAGAMENTO
// ============================================

export const PAYMENT_CATEGORIES = ['Dinheiro', 'PIX', 'Cartão', 'Boleto', 'Misto não identificado'];

// Separa uma forma_pagamento (simples ou "misto|forma:valor|...") em categorias do relatório.
// Débito e Crédito são somados como "Cartão". Se a soma das partes do misto não bater
// com o valor real da transação, a diferença cai em "Misto não identificado" (não some dinheiro).
const parseFormaPagamento = (forma, valor) => {
  const valorNum = parseFloat(valor) || 0;

  if (!forma) return [{ categoria: 'Misto não identificado', valor: valorNum }];

  if (forma.startsWith('misto|')) {
    const partes = forma.replace('misto|', '').split('|');
    const valores = { dinheiro: 0, pix: 0, cartao: 0 };
    partes.forEach(p => {
      const [chave, val] = p.split(':');
      if (chave in valores) valores[chave] = parseFloat(val) || 0;
    });

    // O campo "dinheiro" do misto guarda o valor BRUTO entregue em espécie (BudgetManager
    // permite dinheiro > parte necessária e calcula troco - ver o checador "soma > total = troco ok"
    // em BudgetManager.js). Isso pode deixar a soma das partes maior que cash_transactions.valor
    // (que é o total líquido do pedido). Esse excesso é sempre troco, e o troco só existe na
    // parte em dinheiro — por isso é ela que absorve a diferença, nunca "Misto não identificado".
    const somaPartes = valores.dinheiro + valores.pix + valores.cartao;
    const excesso = Math.max(0, somaPartes - valorNum);
    valores.dinheiro = Math.max(0, valores.dinheiro - excesso);

    const resultado = [
      { categoria: 'Dinheiro', valor: valores.dinheiro },
      { categoria: 'PIX', valor: valores.pix },
      { categoria: 'Cartão', valor: valores.cartao }
    ];

    // Sobra real: dinheiro recebido que nenhuma parte identificada cobre (ex.: soma < valor).
    // Nunca deve ficar negativo aqui — se ficar, é uma inconsistência de dados fora do troco
    // normal (ex.: troco maior que a própria parte em dinheiro), e preferimos logar a investigar
    // a esconder dinheiro do relatório.
    const somaAjustada = valores.dinheiro + valores.pix + valores.cartao;
    const sobra = valorNum - somaAjustada;
    if (sobra < -0.01) {
      console.warn('Relatório de pagamento: sobra negativa inesperada em transação misto', { forma, valor, sobra });
    }
    if (sobra > 0.01) {
      resultado.push({ categoria: 'Misto não identificado', valor: sobra });
    }
    return resultado;
  }

  const categoria = forma === 'dinheiro' ? 'Dinheiro'
    : forma === 'pix' ? 'PIX'
    : (forma === 'cartao_debito' || forma === 'cartao_credito') ? 'Cartão'
    : forma === 'boleto' ? 'Boleto'
    : 'Misto não identificado';
  return [{ categoria, valor: valorNum }];
};

// Retorna totais por forma de pagamento agrupados por dia (chave 'YYYY-MM-DD', calendário SP),
// com base no dinheiro efetivamente recebido em cash_transactions (tipo = 'venda').
export const getPaymentMethodReport = async (startDate, endDate) => {
  try {
    const data = await fetchAllRows(() => supabase
      .from('cash_transactions')
      .select('id, valor, forma_pagamento, created_at, budgets(customer_name)')
      .eq('tipo', 'venda')
      .gte('created_at', startDate.toISOString())
      .lt('created_at', endDate.toISOString())
      .order('created_at', { ascending: true })
      .order('id'));

    const porDia = {};
    const mistoDetalhe = [];
    (data || []).forEach(tx => {
      const key = spDateKey(new Date(tx.created_at));
      if (!porDia[key]) {
        porDia[key] = PAYMENT_CATEGORIES.reduce((acc, cat) => ({ ...acc, [cat]: 0 }), { date: key, total: 0 });
      }
      parseFormaPagamento(tx.forma_pagamento, tx.valor).forEach(({ categoria, valor }) => {
        porDia[key][categoria] += valor;
        porDia[key].total += valor;
        if (categoria === 'Misto não identificado' && valor > 0.01) {
          mistoDetalhe.push({
            id: tx.id,
            forma_pagamento: tx.forma_pagamento,
            valor: parseFloat(tx.valor) || 0,
            diferenca: valor,
            dateKey: key,
            created_at: tx.created_at,
            customer_name: tx.budgets?.customer_name || null
          });
        }
      });
    });

    return { porDia, mistoDetalhe };
  } catch (error) {
    console.error('Erro ao buscar relatório por forma de pagamento:', error);
    return { porDia: {}, mistoDetalhe: [] };
  }
};

// ============================================
// FILTROS DO DIA (limpeza automática à meia-noite)
// ============================================

// Início do dia em Fortaleza (UTC-3, sem horário de verão), mesmo padrão de getTodayPendingPaymentsCount
const fortalezaTodayStart = () => `${ceFortaleza(new Date())}T00:00:00-03:00`;

export const getTodayBudgets = async () => {
  try {
    const todayStart = fortalezaTodayStart();
    return await fetchAllRows(() => supabase
      .from('budgets')
      .select(`
        *,
        budget_items (
          id,
          product_id,
          product_name,
          quantity,
          unit_price,
          total_price
        )
      `)
      .not('status', 'in', '("delivered","cancelled")')
      .or(`created_at.gte."${todayStart}",manter_orcamento.eq.true`)
      .order('created_at', { ascending: false })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar orçamentos do dia:', error);
    return [];
  }
};

export const getPendingPayments = async () => {
  try {
    return await fetchAllRows(() => supabase
      .from('budgets')
      .select(`
        id,
        customer_name,
        total,
        payment_method,
        payment_status,
        entrada_valor,
        sale_type,
        created_at,
        status,
        budget_items (
          product_name,
          quantity,
          unit_price,
          total_price
        )
      `)
      .in('payment_status', ['a_receber', 'parcial'])
      .not('status', 'in', '("cancelled","delivered")')
      .order('created_at', { ascending: true })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar pagamentos pendentes:', error);
    return [];
  }
};

export const getTodayDeliveryRoutes = async () => {
  try {
    return await fetchAllRows(() => supabase
      .from('delivery_routes')
      .select(`
        *,
        budgets (
          id,
          total,
          payment_method,
          payment_status,
          entrada_valor,
          delivery_address,
          sale_type,
          budget_items (
            product_name,
            quantity,
            unit_price,
            total_price
          ),
          customers (
            whatsapp
          )
        )
      `)
      .gte('created_at', fortalezaTodayStart())
      .not('status', 'in', '("delivered","cancelled")')
      .order('created_at', { ascending: false })
      .order('id'));
  } catch (error) {
    console.error('Erro ao buscar rotas do dia:', error);
    return [];
  }
};

// ============================================
// ESTATÍSTICAS
// ============================================

const SALE_STATUSES = ['confirmed', 'delivered'];

// Função RPC ainda não criada no banco (sql/004 não rodado)
const isMissingRpc = (error) => error?.code === 'PGRST202' || error?.code === '42883';
let rpcFallbackWarned = false;
const warnRpcFallback = (error) => {
  if (rpcFallbackWarned) return;
  rpcFallbackWarned = true;
  console.warn('Funções do sql/004_dashboard_aggregates.sql não encontradas; usando consultas paginadas.', error);
};

// Cada número do painel falha sozinho: loga e devolve o valor padrão, sem derrubar os outros
const safeFigure = async (label, fn, fallback) => {
  try {
    return await fn();
  } catch (error) {
    console.error(`Erro ao calcular ${label}:`, error);
    return fallback;
  }
};

// Faturamento total e base do ticket médio (vendas confirmed/delivered com payment_status 'pago'), histórico completo
const getSalesTotals = async () => {
  const { data, error } = await supabase.rpc('sales_totals');
  if (!error) {
    const row = (data && data[0]) || {};
    return {
      totalRevenue: Number(row.total_revenue) || 0,
      paidTotal: Number(row.paid_total) || 0,
      paidCount: Number(row.paid_count) || 0
    };
  }
  if (!isMissingRpc(error)) throw error;
  warnRpcFallback(error);
  const sales = await fetchAllRows(() => supabase
    .from('budgets')
    .select('id, total, payment_status')
    .in('status', SALE_STATUSES)
    .order('id'));
  const paid = sales.filter(b => b.payment_status === 'pago');
  return {
    totalRevenue: sales.reduce((sum, b) => sum + parseFloat(b.total || 0), 0),
    paidTotal: paid.reduce((sum, b) => sum + parseFloat(b.total || 0), 0),
    paidCount: paid.length
  };
};

const getTopProducts = async (limit = 5) => {
  const { data, error } = await supabase.rpc('top_products', { p_limit: limit });
  if (!error) {
    return (data || []).map(p => ({ name: p.name, qty: Number(p.qty) || 0, revenue: Number(p.revenue) || 0 }));
  }
  if (!isMissingRpc(error)) throw error;
  warnRpcFallback(error);
  // Sem a função no banco: só os últimos 90 dias, para não paginar o histórico inteiro de itens
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const items = await fetchAllRows(() => supabase
    .from('budget_items')
    .select('id, product_name, quantity, total_price, budgets!inner(status, created_at)')
    .in('budgets.status', SALE_STATUSES)
    .gte('budgets.created_at', since)
    .order('id'));
  const productMap = {};
  items.forEach(item => {
    const name = item.product_name;
    if (!productMap[name]) productMap[name] = { name, qty: 0, revenue: 0 };
    productMap[name].qty += parseInt(item.quantity || 0);
    productMap[name].revenue += parseFloat(item.total_price || 0);
  });
  return Object.values(productMap)
    .sort((a, b) => b.qty - a.qty)
    .slice(0, limit);
};

export const getOverviewStats = async () => {
  // Limites do mês no calendário de Fortaleza
  const [year, month] = ceFortaleza(new Date()).split('-');
  const nextMonthDate = new Date(Number(year), Number(month), 1); // month é 1-based → vira o mês seguinte
  const startOfMonth = `${year}-${month}-01T00:00:00-03:00`;
  const startOfNextMonth = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01T00:00:00-03:00`;
  const startOfWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const headBudgets = () => supabase.from('budgets').select('id', { count: 'exact', head: true });
  const count = async (query) => {
    const { count: n, error } = await query;
    if (error) throw error;
    return n || 0;
  };
  const pending = (query) => query
    .in('payment_status', ['a_receber', 'parcial'])
    .not('status', 'in', '("cancelled","delivered")');

  const [
    totals, monthSales, weekCount, presencial, online, cancelled, delivered,
    pendingCurrentData, pendingHistoricalCount, topProducts
  ] = await Promise.all([
    safeFigure('faturamento e ticket médio', getSalesTotals, { totalRevenue: 0, paidTotal: 0, paidCount: 0 }),
    safeFigure('vendas do mês', () => fetchAllRows(() => supabase
      .from('budgets')
      .select('id, total')
      .in('status', SALE_STATUSES)
      .gte('created_at', startOfMonth)
      .lt('created_at', startOfNextMonth)
      .order('id')), []),
    safeFigure('vendas da semana', () => count(headBudgets().in('status', SALE_STATUSES).gte('created_at', startOfWeek)), 0),
    safeFigure('vendas presenciais', () => count(headBudgets().in('status', SALE_STATUSES).or('sale_type.eq.presencial,sale_type.is.null,sale_type.eq.')), 0),
    safeFigure('vendas online', () => count(headBudgets().in('status', SALE_STATUSES).eq('sale_type', 'online')), 0),
    safeFigure('cancelados', () => count(headBudgets().eq('status', 'cancelled')), 0),
    safeFigure('entregues', () => count(supabase.from('delivery_routes').select('id', { count: 'exact', head: true }).eq('status', 'delivered')), 0),
    safeFigure('a receber do mês', () => fetchAllRows(() => pending(supabase
      .from('budgets')
      .select('id, total, payment_status, entrada_valor'))
      .gte('created_at', startOfMonth)
      .lt('created_at', startOfNextMonth)
      .order('id')), []),
    safeFigure('pendentes de meses anteriores', () => count(pending(headBudgets()).lt('created_at', startOfMonth)), 0),
    safeFigure('produtos mais vendidos', () => getTopProducts(5), [])
  ]);

  // Vendido no mês: soma de total de toda venda confirmed/delivered do mês, qualquer payment_status
  // (mesmo critério de sales_totals.total_revenue e do cabeçalho do histórico diário)
  const monthRevenue = monthSales.reduce((sum, b) => sum + parseFloat(b.total || 0), 0);

  // Ticket médio: mesma fórmula de antes (vendas confirmed/delivered com pagamento 'pago'), agora sobre todo o histórico
  const avgTicket = totals.paidCount > 0 ? totals.paidTotal / totals.paidCount : 0;

  const pendingTotal = pendingCurrentData.reduce((sum, b) => {
    if (b.payment_status === 'a_receber') return sum + parseFloat(b.total || 0);
    if (b.payment_status === 'parcial') return sum + Math.max(0, parseFloat(b.total || 0) - parseFloat(b.entrada_valor || 0));
    return sum;
  }, 0);

  return {
    monthCount: monthSales.length,
    weekCount,
    totalRevenue: totals.totalRevenue,
    monthRevenue,
    avgTicket,
    delivered,
    cancelled,
    presencial,
    online,
    pendingTotal,
    pendingHistoricalCount,
    topProducts
  };
};

// ============================================
// CAIXA
// ============================================

export const getOpenSession = async (tipo = 'presencial') => {
  try {
    const today = ceFortaleza(new Date());
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .eq('status', 'aberto')
      .eq('data', today)
      .eq('tipo', tipo)
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar sessão aberta:', error);
    return null;
  }
};

export const getOnlineSession = async () => {
  try {
    const today = ceFortaleza(new Date());
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .eq('status', 'aberto')
      .eq('data', today)
      .eq('tipo', 'online')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar sessão online:', error);
    return null;
  }
};

export const openCashSession = async (turno, saldo_inicial, saldo_inicial_detalhes, tipo = 'presencial') => {
  try {
    const today = ceFortaleza(new Date());
    const { data, error } = await supabase
      .from('cash_sessions')
      .insert([{ turno, data: today, saldo_inicial, saldo_inicial_detalhes, status: 'aberto', tipo }])
      .select()
      .single();
    if (error) throw error;
    return { success: true, data };
  } catch (error) {
    console.error('Erro ao abrir caixa:', error);
    return { success: false, error };
  }
};

export const closeCashSession = async (sessionId, saldo_final, saldo_final_detalhes) => {
  try {
    const { error } = await supabase
      .from('cash_sessions')
      .update({ status: 'fechado', saldo_final, saldo_final_detalhes, closed_at: new Date().toISOString() })
      .eq('id', sessionId);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao fechar caixa:', error);
    return { success: false, error };
  }
};

export const updateFundoTarde = async (sessionId, fundo_proximo_turno, fundo_proximo_turno_detalhes) => {
  try {
    const { error } = await supabase
      .from('cash_sessions')
      .update({ fundo_proximo_turno, fundo_proximo_turno_detalhes })
      .eq('id', sessionId);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao registrar fundo de troco:', error);
    return { success: false, error };
  }
};

export const getUltimoSaldoFechado = async () => {
  try {
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('saldo_final, saldo_final_detalhes')
      .eq('status', 'fechado')
      .eq('tipo', 'presencial')
      .not('saldo_final_detalhes', 'is', null)
      .order('closed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar último saldo fechado:', error);
    return null;
  }
};

export const getUltimoFundoTarde = async () => {
  try {
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('fundo_proximo_turno, fundo_proximo_turno_detalhes')
      .eq('turno', 'tarde')
      .eq('status', 'fechado')
      .eq('tipo', 'presencial')
      .not('fundo_proximo_turno', 'is', null)
      .order('closed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao buscar fundo de troco anterior:', error);
    return null;
  }
};

export const getSessionTransactions = async (sessionId) => {
  try {
    const { data, error } = await supabase
      .from('cash_transactions')
      .select('*')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar transações:', error);
    return [];
  }
};

export const createCashTransaction = async (transaction) => {
  try {
    const { data, error } = await supabase
      .from('cash_transactions')
      .insert([transaction])
      .select()
      .single();
    if (error) throw error;
    return { success: true, data };
  } catch (error) {
    console.error('Erro ao criar transação:', error);
    return { success: false, error };
  }
};

export const confirmBudgetPayment = async ({ budgetId, valor, formaPagamento, saleType, observacao }) => {
  try {
    const session = saleType === 'online'
      ? await getOnlineSession()
      : await getOpenSession();

    const txResult = await createCashTransaction({
      session_id: session?.id || null,
      budget_id: budgetId,
      tipo: 'venda',
      valor,
      forma_pagamento: formaPagamento,
      sale_type: saleType,
      payment_status: 'pago',
      observacao,
    });
    if (!txResult.success) {
      throw new Error('falha ao registrar no caixa');
    }

    const { error } = await supabase
      .from('budgets')
      .update({ payment_status: 'pago' })
      .eq('id', budgetId);
    if (error) throw new Error('pagamento registrado no caixa, mas falha ao atualizar o orçamento');

    return { success: true, hadSession: !!session };
  } catch (error) {
    console.error('Erro ao confirmar pagamento do orçamento:', error);
    return { success: false, error: error.message || 'erro desconhecido' };
  }
};

export const confirmBudgetPaymentBatchMarkOnly = async (budgetIds) => {
  try {
    let count = 0;
    for (const id of budgetIds) {
      const { error } = await supabase
        .from('budgets')
        .update({ payment_status: 'pago' })
        .eq('id', id);
      if (error) throw error;
      count++;
    }
    return { success: true, count };
  } catch (error) {
    console.error('Erro ao confirmar pagamentos em lote:', error);
    return { success: false, error: error.message || 'erro desconhecido' };
  }
};

export const getTodayPendingPaymentsCount = async () => {
  try {
    const today = ceFortaleza(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = ceFortaleza(tomorrow);
    const { count, error } = await supabase
      .from('budgets')
      .select('id', { count: 'exact', head: true })
      .in('payment_status', ['a_receber', 'parcial'])
      .not('status', 'in', '("cancelled","delivered")')
      .gte('created_at', today + 'T00:00:00-03:00')
      .lt('created_at', tomorrowStr + 'T00:00:00-03:00');
    if (error) throw error;
    return count || 0;
  } catch (error) {
    console.error('Erro ao contar pagamentos pendentes de hoje:', error);
    return 0;
  }
};

export const getTodaySessions = async (tipo = 'presencial') => {
  try {
    const today = ceFortaleza(new Date());
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .eq('data', today)
      .eq('tipo', tipo)
      .order('opened_at', { ascending: true });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar sessões do dia:', error);
    return [];
  }
};

export const deleteCashTransaction = async (id) => {
  try {
    const { error } = await supabase
      .from('cash_transactions')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao excluir transação:', error);
    return { success: false, error };
  }
};

export const updateCashSessionSaldoFinal = async (id, saldo_final, saldo_final_detalhes) => {
  try {
    const { error } = await supabase
      .from('cash_sessions')
      .update({ saldo_final, saldo_final_detalhes })
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar saldo final:', error);
    return { success: false, error };
  }
};

export const updateCashSessionSaldoInicial = async (id, saldo_inicial, saldo_inicial_detalhes) => {
  try {
    const { error } = await supabase
      .from('cash_sessions')
      .update({ saldo_inicial, saldo_inicial_detalhes })
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar saldo inicial:', error);
    return { success: false, error };
  }
};

export const getTodayTransactions = async () => {
  try {
    const today = ceFortaleza(new Date());
    const { data, error } = await supabase
      .from('cash_transactions')
      .select('*, cash_sessions(data), budgets(customer_name)')
      .gte('created_at', today + 'T00:00:00')
      .lte('created_at', today + 'T23:59:59')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar transações do dia:', error);
    return [];
  }
};

export const getSessionsByDate = async (date) => {
  try {
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .eq('data', date)
      .order('opened_at', { ascending: true });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar sessões por data:', error);
    return [];
  }
};

export const getTransactionsByDate = async (date) => {
  try {
    const { data, error } = await supabase
      .from('cash_transactions')
      .select('*, budgets(customer_name)')
      .gte('created_at', `${date}T00:00:00`)
      .lte('created_at', `${date}T23:59:59`)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('Erro ao buscar transações por data:', error);
    return [];
  }
};

// ============================================
// CONFIGURAÇÕES (PIN)
// ============================================

export const getAppPin = async () => {
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'admin_pin')
      .maybeSingle();
    if (error) throw error;
    return data?.value || null;
  } catch (error) {
    console.error('Erro ao buscar PIN:', error);
    return null;
  }
};

export const setAppPin = async (pin) => {
  try {
    const { error } = await supabase
      .from('app_settings')
      .upsert({ key: 'admin_pin', value: pin }, { onConflict: 'key' });
    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error('Erro ao salvar PIN:', error);
    return { success: false, error };
  }
};
