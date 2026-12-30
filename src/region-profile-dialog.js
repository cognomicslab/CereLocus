import {
  MEG_SYMBOLS,
  buildRegionMultimodalProfile,
  clinicalReadout,
  formatSigFigs,
  percentileText,
} from './region-profile-metrics.js';
import { createProfileView, loadProfileAssets } from './region-profile-view.js';

function rawText(item) {
  if (item.value === null) return '—';
  return [formatSigFigs(item.value), item.unit].filter(Boolean).join(' ');
}

function createDialogView(document, english, onOpenBrainMap) {
  const view = createProfileView(document, english);
  const { make, rail } = view;
  const local = (zh, en) => english ? en : zh;

  function section(title) {
    const block = make('section', 'mm-dialog-block');
    block.append(make('h4', 'mm-dialog-title', title));
    return block;
  }

  function note(text) {
    return make('div', 'mm-dialog-note', text);
  }

  function addAction(row, spec, title) {
    if (!onOpenBrainMap) return;
    const action = make('button', 'mm-dialog-map', local('脑图 ↗', 'Map ↗'));
    action.type = 'button';
    action.dataset.mapId = spec;
    action.setAttribute('aria-label', local('打开脑图 ', 'Open map for ') + title);
    action.title = local('全脑参考分布·分区体系可能不同',
      'Whole-brain reference · parcellation may differ');
    if (spec.startsWith('ahba:')) {
      action.setAttribute('aria-describedby', 'mmGeneScope');
    }
    action.onclick = () => onOpenBrainMap(spec);
    row.append(action);
  }

  function dataRow(kind, item, name, spec = item.id, value = rawText(item)) {
    const row = make('div', 'mm-dialog-row mm-dialog-' + kind);
    row.dataset.mapId = spec;
    row.append(
      make('strong', 'mm-dialog-name', name),
      rail(item, kind === 'pet'),
      make('span', 'mm-dialog-rank', percentileText(item)),
      make('span', 'mm-dialog-value', value),
    );
    addAction(row, spec, name);
    return row;
  }

  return { ...view, local, section, note, addAction, dataRow };
}

function petSection(view, profile) {
  const { make, local, section, dataRow } = view;
  const block = section(local('PET / SPECT · 递质与突触', 'PET / SPECT · Transmitters & synapses'));
  if (profile.isCerebellum) {
    block.append(make('div', 'mm-dialog-warning', local(
      '斜线标记的示踪剂以小脑为动力学参照区。小脑值需谨慎解读，未纳入突出靶点。',
      'Hatched tracers use a cerebellar kinetic reference. Interpret with caution. ' +
        'These targets are excluded from highlights.',
    )));
  }
  const kinds = {
    receptor: local('受体', 'Receptor'),
    transporter: local('转运体', 'Transporter'),
    synaptic: 'SV2A',
  };
  const targets = [...profile.transmitters].sort((left, right) =>
    (right.percentile ?? -1) - (left.percentile ?? -1),
  );
  for (const item of targets) {
    const row = dataRow('pet', item, item.shortLabel);
    const meta = make('div', 'mm-dialog-meta');
    meta.append(
      make('span', 'mm-dialog-system', item.group),
      make('span', 'mm-dialog-kind', kinds[item.kind] + (item.id === 'pet_gabaa' ? ' (BZ)' : '')),
      make('span', 'mm-dialog-tracer', item.tracer || '—'),
    );
    if (/^10\.\d{4,9}\/[-._()/:a-z0-9]+$/i.test(item.doi)) {
      const link = make('a', 'mm-dialog-doi', 'DOI ↗');
      link.href = 'https://doi.org/' + item.doi;
      link.title = item.doi;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      meta.append(link);
    }
    if (item.cerebellarCaveat) {
      meta.append(make('strong', 'mm-dialog-reference', local('参照区', 'Reference')));
    }
    if (item.lowSpecificBinding) {
      const nearReference = local('接近参照水平', 'Near ref');
      meta.append(make('strong', 'mm-dialog-kind mm-dialog-near-ref', nearReference));
    }
    if (item.pool.excludeCerebellum) meta.append(view.note(item.pool.label));
    row.append(meta);
    block.append(row);
  }
  block.append(view.note(local(
    'NAT（[11C]MRB，以枕叶为参照）在主要投射区外、DAT（[123I]FP-CIT）在纹状体外的特异性结合较低。' +
      '[11C]Flumazenil 反映的是对苯二氮䓬类药物敏感的 GABA-A 受体亚型。',
    'Specific binding is low outside major projection areas for NAT ([11C]MRB, occipital ' +
      'reference) and outside the striatum for DAT ([123I]FP-CIT). ' +
      '[11C]Flumazenil indexes benzodiazepine-sensitive GABA-A receptor subtypes.',
  )));
  return block;
}

function hierarchySection(view, profile) {
  const { section, local, note, label, dataRow } = view;
  const block = section(local('层级、微结构与演化', 'Hierarchy, microstructure & evolution'));
  if (!profile.isCortical) {
    block.append(note(local('已略去皮层专属指标。', 'Cortical-only measures are omitted.')));
  }
  for (const item of profile.hierarchy.items) {
    if (item.value === null) continue;
    const row = dataRow('hierarchy', item, label(item));
    const z = item.z === null ? '—' : item.z.toFixed(2);
    const scope = item.pool.rightHemiOnly ? ' · ' + item.pool.label : '';
    row.append(note('z ' + z + scope));
    block.append(row);
  }
  return block;
}

function megSection(view, meg) {
  const { make, section, local, label, bandBar, addAction } = view;
  const block = section(local('MEG · 电生理', 'MEG · Electrophysiology'));
  const bands = make('div', 'mm-dialog-bands');
  [...meg.bands, meg.timescale].forEach((item, index) => {
    const column = make('div', 'mm-dialog-band');
    column.append(
      make('strong', 'mm-dialog-rank', percentileText(item)),
      bandBar(item, MEG_SYMBOLS[index] || 'τ'),
      make('span', 'mm-dialog-value', rawText(item)),
    );
    addAction(column, item.id, label(item));
    bands.append(column);
  });
  block.append(bands);
  return block;
}

function metabolismSection(view, metabolism) {
  const { section, local, note, dataRow, label } = view;
  const block = section(local('脑代谢与灌注', 'Metabolism & perfusion'));
  for (const item of metabolism.items) {
    block.append(dataRow('metabolism', item, label(item)));
  }
  if (metabolism.glycolysisContrast !== null) {
    const delta = 'Δz = ' + metabolism.glycolysisContrast.toFixed(2);
    block.append(note(local(
      `描述性糖氧代谢差 ${delta}，仅供参照，非实测糖酵解率。`,
      `Descriptive glucose–oxygen contrast ${delta}. Glycolysis was not measured directly.`,
    )));
  }
  return block;
}

function geneticsSection(view, genetics) {
  const { make, local, section, note, label, dataRow } = view;
  const block = section(local('AHBA · 基因表达', 'AHBA · Transcriptomics'));
  block.append(make('div', 'mm-dialog-coverage', genetics.coverage.fullText));
  if (!genetics.markerGenes.length) return block;
  const scope = note(local('脑图 · 全脑参考分布·分区体系可能不同',
    'Maps · Whole-brain reference · parcellation may differ'));
  scope.id = 'mmGeneScope';
  block.append(scope, make('h5', 'mm-dialog-subtitle',
    local('标志基因 · 归一化表达', 'Marker genes · normalized expression')));
  const markers = make('div', 'mm-dialog-markers');
  const expression = item => item.value === null ? '—' : item.value.toFixed(3);
  for (const item of genetics.markerGenes) {
    const spec = 'ahba:' + item.symbol;
    const row = dataRow('marker', item, item.symbol, spec, expression(item));
    row.append(note(local(item.tagZh, item.tagEn)));
    markers.append(row);
  }
  block.append(markers, make('h5', 'mm-dialog-subtitle',
    local('基因集 · 匹配数 / 总数 · 平均表达', 'Gene sets · matched / total · mean expression')));
  const groups = {
    neurotransmitter: local('递质', 'Neurotransmitter'),
    celltype: local('细胞类型', 'Cell type'),
    clinical: local('临床', 'Clinical'),
    cognition: local('认知', 'Cognition'),
    enigma_gwas: 'ENIGMA GWAS',
  };
  for (const item of genetics.geneSets) {
    const row = dataRow('set', item, label(item), 'ahba:' + item.id, expression(item));
    const ratio = item.matchedCount + '/' + item.declaredCount;
    row.append(note((groups[item.group] || item.group) + ' · ' + ratio));
    block.append(row);
  }
  block.append(note(local('空间基因表达共分布 ≠ 疾病原发定位',
    'Spatial gene expression ≠ disease localization')));
  return block;
}

function forestRail(view, item, limit) {
  const { make, paint } = view;
  const rail = make('span', 'mm-rail mm-dialog-forest');
  if (item.d === null) {
    rail.className += ' is-hatched';
    return rail;
  }
  const position = value => 50 + 50 * value / limit;
  if (item.se > 0) {
    const radius = 1.96 * item.se;
    const interval = make('span', 'mm-dialog-ci');
    interval.style.left = position(item.d - radius) + '%';
    interval.style.width = 100 * radius / limit + '%';
    interval.title = '95% CI [' + (item.d - radius).toFixed(3) + ', ' +
      (item.d + radius).toFixed(3) + ']';
    rail.append(interval);
  }
  const mark = make('span', 'mm-dot');
  mark.style.left = position(item.d) + '%';
  paint(mark, 50 + 100 * item.d);
  rail.append(mark);
  return rail;
}

function clinicalSection(view, clinical, english) {
  const { section, local, note, make, addAction } = view;
  if (!clinical.available) {
    return note(local(
      'ENIGMA 临床效应量仅原生覆盖 Desikan–Killiany 68 皮层 + 14 皮层下脑区',
      'ENIGMA covers only the 68 cortical and 14 subcortical Desikan–Killiany regions.',
    ));
  }
  const cortical = clinical.metric === 'ct';
  const measure = cortical ? local('皮层厚度 CT', 'Cortical thickness CT')
    : local('皮层下体积 SV', 'Subcortical volume SV');
  const block = section("ENIGMA · " + measure + " · Cohen's d");
  // A common symmetric domain includes the furthest confidence bound for this ROI.
  const extent = clinical.items.map(item => Math.abs(item.d) + 1.96 * (item.se ?? 0));
  const limit = Math.ceil(Math.max(0.5, ...extent) * 10) / 10;
  const zero = local('0 (源表记录，精度未知)', '0 (source zero; precision unspecified)');
  const probability = (value, sourceZero) => sourceZero ? zero : formatSigFigs(value);
  block.append(note(local('横轴', 'Axis') + ` −${limit} … 0 … +${limit} · 95% CI = d ± 1.96 × SE`));
  for (const item of clinical.items) {
    const row = make('div', 'mm-dialog-row mm-dialog-disorder');
    row.dataset.mapId = item.brainMapSpec;
    const name = local(item.labelZh, item.labelEn);
    row.append(
      make('strong', 'mm-dialog-name', name),
      forestRail(view, item, limit),
      make('span', 'mm-dialog-value', clinicalReadout(item, english)),
    );
    if (item.fdrSignificant) row.append(make('strong', 'mm-dialog-fdr', 'FDR < 0.05'));
    addAction(row, item.brainMapSpec, name);
    const counts = local('N 对照 / 患者', 'N controls / cases') +
      ` ${item.nControls ?? '—'} / ${item.nPatients ?? '—'}`;
    let raw = 'p ' + probability(item.p, item.pZeroRaw);
    if (item.fdrUnreported && item.p !== null) raw += local(' (未校正)', ' (uncorr.)');
    const fdr = item.fdrUnreported
      ? local('FDR 未报告', 'FDR unreported')
      : 'FDR ' + probability(item.fdr, item.fdrZeroRaw);
    const stats = [raw, fdr, counts];
    row.append(note(stats.join(' · ')));
    block.append(row);
  }
  if (cortical) {
    block.append(note(local(
      '仅当 SE > 0 时绘制 95% CI。ADHD CT 的源表标准误为负，ASD CT 缺少标准误，均不绘制。',
      '95% CI requires SE > 0. ADHD CT has negative source SE and ASD CT has no SE.',
    )));
  } else {
    block.append(note(local(
      'SCZ / MDD / BD / ADHD / OCD 的皮层下体积源表未报告 FDR 校正后的 p 值。有原始 p 值时显示未校正值。',
      'SCZ / MDD / BD / ADHD / OCD subcortical volume tables omit FDR-adjusted p values. ' +
        'Uncorrected p values are shown where available.',
    )));
    block.append(note(local(
      'MDD / BD / ADHD / ASD / OCD 的 7 对皮层下核团在源表中左右同值，不作侧化解释。',
      'MDD / BD / ADHD / ASD / OCD have identical values for all seven bilateral pairs. ' +
        'Do not infer lateralization.',
    )));
    block.append(note(local(
      '仅当 SE > 0 时绘制 95% CI。ADHD SV 和 ASD SV 缺少标准误。',
      '95% CI requires SE > 0. ADHD SV and ASD SV have no reported SE.',
    )));
  }
  return block;
}

export async function mountProfileDialog({
  document, parent, atlasId, regionId, english, isCurrent, getAtlasRegions, onOpenBrainMap,
}) {
  if (!isCurrent()) return;
  const view = createDialogView(document, english, onOpenBrainMap);
  const { make, local } = view;
  const section = make('section', 'analysis-section mm-dialog-section');
  section.id = 'mmProfile';
  const heading = make('h3', 'mm-dialog-heading',
    local('多模态脑区剖面', 'Multimodal Brain Profile'));
  heading.tabIndex = -1;
  const status = view.note(local('正在加载…', 'Loading…'));
  status.setAttribute('role', 'status');
  section.append(heading, status);
  parent.append(section);

  let assets;
  try {
    assets = await loadProfileAssets(atlasId, isCurrent);
  } catch {
    if (isCurrent()) status.textContent = local('加载失败，请重新打开详情。', 'Reopen to retry.');
    return;
  }
  if (!assets || !isCurrent()) return;
  const profile = buildRegionMultimodalProfile({
    ...assets, regionId, english, atlasRegions: getAtlasRegions(),
  });
  const header = make('div', 'mm-dialog-header');
  header.append(
    make('strong', 'mm-dialog-headline', profile.summary.headline),
    make('span', 'mm-dialog-scope', profile.referencePool.label),
  );
  // Keep the focusable heading mounted while the loading indicator is replaced.
  status.replaceWith(header);
  section.append(view.note(local(
    'P 表示同类组织内的百分位，按各指标的有效脑区计算。蓝色偏低，橙色偏高，— 表示缺失。',
    'P ranks valid regions of the same tissue per measure. Blue is low, orange high, — missing.',
  )));
  if (onOpenBrainMap) {
    section.append(view.note(local(
      '点击任一「脑图 ↗」可打开全脑参考图。连续图或原生分区的参照范围可能与当前图谱分区不同。',
      'Each Map ↗ opens a whole-brain reference map. Its continuous or native reference ' +
        'pool may differ from the current atlas parcellation.',
    )));
  }
  section.append(petSection(view, profile), hierarchySection(view, profile));
  if (profile.meg.hasData) section.append(megSection(view, profile.meg));
  section.append(
    metabolismSection(view, profile.metabolism),
    geneticsSection(view, profile.genetics),
    clinicalSection(view, profile.clinical, english),
  );
}
