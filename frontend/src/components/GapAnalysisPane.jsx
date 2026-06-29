import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    GitCompareArrows, Upload, ChevronDown, ChevronRight, CheckCircle2,
    XCircle, AlertTriangle, Download, Loader2, FileJson, FileSpreadsheet,
    Database, ArrowRight, BarChart3, TreePine, Layers
} from 'lucide-react';
import { useProjectContext } from '../context/ProjectContext';
import { api } from '../services/api';

// ─── Color helpers ───
const matchColor = (pct) => {
    if (pct >= 90) return 'text-emerald-400';
    if (pct >= 70) return 'text-yellow-400';
    if (pct >= 50) return 'text-orange-400';
    return 'text-red-400';
};
const matchBg = (pct) => {
    if (pct >= 90) return 'bg-emerald-500/20 border-emerald-500/40';
    if (pct >= 70) return 'bg-yellow-500/20 border-yellow-500/40';
    if (pct >= 50) return 'bg-orange-500/20 border-orange-500/40';
    return 'bg-red-500/20 border-red-500/40';
};
const matchBarColor = (pct) => {
    if (pct >= 90) return 'bg-emerald-500';
    if (pct >= 70) return 'bg-yellow-500';
    if (pct >= 50) return 'bg-orange-500';
    return 'bg-red-500';
};
const variableTreeGroups = (report, side) => {
    const comparisons = report?.variable_lineage_comparisons || [];
    const stepsKey = side === 'workflow' ? 'workflow_steps' : 'reference_steps';
    const presentKey = side === 'workflow' ? 'workflow_present' : 'reference_present';

    return comparisons
        .filter(comp => comp?.[presentKey] && Array.isArray(comp?.[stepsKey]) && comp[stepsKey].length > 0)
        .map((comp, idx) => ({
            label: comp.variable_name || `Variable ${idx + 1}`,
            steps: comp[stepsKey].map(step => ({
                source_table: step?.source_table || '',
                target_table: step?.target_table || '',
                target_columns: step?.target_column ? [step.target_column] : [],
                transformation_logic: step?.target_column
                    ? { [step.target_column]: step?.transformation_logic || '' }
                    : {}
            }))
        }));
};
const graphEdgePreview = (graph) => (graph?.edges || [])
    .map(edge => ({
        source: edge.source || '',
        target: edge.target || '',
        detail: edge.data?.source_file || ''
    }));
const splitCsvLine = (line) => {
    const values = [];
    let value = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        const next = line[i + 1];
        if (char === '"' && inQuotes && next === '"') {
            value += '"';
            i += 1;
        } else if (char === '"') {
            inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
            values.push(value.trim());
            value = '';
        } else {
            value += char;
        }
    }
    values.push(value.trim());
    return values;
};
const parseReferencePreview = (text, format) => {
    const raw = (text || '').trim();
    if (!raw) return { hops: [], columns: 0, error: '' };
    try {
        if (format === 'csv') {
            const lines = raw.split(/\r?\n/).filter(Boolean);
            const headers = splitCsvLine(lines[0] || '').map(header => header.trim().toLowerCase().replace(/\s+/g, '_'));
            const sourceIdx = headers.indexOf('source_table');
            const targetIdx = headers.indexOf('target_table');
            const targetColIdx = headers.indexOf('target_column');
            const hopMap = new Map();
            let columns = 0;
            lines.slice(1).forEach(line => {
                const values = splitCsvLine(line);
                const source = values[sourceIdx] || '';
                const target = values[targetIdx] || '';
                const targetColumn = values[targetColIdx] || '';
                if (!source || !target) return;
                const key = `${source}→${target}`;
                if (!hopMap.has(key)) {
                    hopMap.set(key, { source, target, columns: new Set() });
                }
                if (targetColumn) {
                    hopMap.get(key).columns.add(targetColumn);
                    columns += 1;
                }
            });
            return {
                hops: Array.from(hopMap.values()).map(hop => ({
                    source: hop.source,
                    target: hop.target,
                    columnCount: hop.columns.size
                })),
                columns,
                error: ''
            };
        }

        const parsed = JSON.parse(raw);
        const rows = Array.isArray(parsed) ? parsed : (parsed.hops || parsed.lineage || []);
        const hopMap = new Map();
        let columns = 0;
        (Array.isArray(rows) ? rows : []).forEach(item => {
            const source = item.source_table || '';
            const target = item.target_table || '';
            if (!source || !target) return;
            const key = `${source}→${target}`;
            if (!hopMap.has(key)) {
                hopMap.set(key, { source, target, columns: new Set() });
            }
            if (Array.isArray(item.target_columns)) {
                item.target_columns.forEach(col => hopMap.get(key).columns.add(col));
                columns += item.target_columns.length;
            } else if (item.target_column) {
                hopMap.get(key).columns.add(item.target_column);
                columns += 1;
            }
        });
        return {
            hops: Array.from(hopMap.values()).map(hop => ({
                source: hop.source,
                target: hop.target,
                columnCount: hop.columns.size
            })),
            columns,
            error: ''
        };
    } catch (err) {
        return { hops: [], columns: 0, error: err?.message || 'Could not parse reference preview.' };
    }
};
const parseVariableMetadataPreview = (text, format) => {
    const raw = (text || '').trim();
    if (!raw) return { variables: 0, layers: [], rows: 0, error: '' };
    try {
        let rows = [];
        if (format === 'csv') {
            const lines = raw.split(/\r?\n/).filter(Boolean);
            const headers = splitCsvLine(lines[0] || '').map(header => header.trim().toLowerCase().replace(/\s+/g, '_'));
            rows = lines.slice(1).map(line => {
                const values = splitCsvLine(line);
                return headers.reduce((acc, header, idx) => ({ ...acc, [header]: values[idx] || '' }), {});
            });
        } else {
            const parsed = JSON.parse(raw);
            rows = Array.isArray(parsed) ? parsed : (parsed.variables || parsed.metadata || parsed.definitions || []);
        }

        const variableNames = new Set();
        const layers = new Set();
        rows.forEach(row => {
            const variable = row.variable_name || row.variable || row.column_name || row.column || row.target_column || '';
            const layer = row.layer_name || row.layer || row.zone || row.domain_layer || row.data_layer || '';
            if (variable) variableNames.add(variable);
            if (layer) layers.add(layer);
        });
        return {
            variables: variableNames.size,
            layers: Array.from(layers),
            rows: rows.length,
            error: ''
        };
    } catch (err) {
        return { variables: 0, layers: [], rows: 0, error: err?.message || 'Could not parse metadata preview.' };
    }
};
const csvEscape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
const cleanText = (value) => String(value || '').trim();
const normText = (value) => cleanText(value).toLowerCase().replace(/[`"']/g, '');
const normLogic = (value) => normText(value).replace(/\s+/g, ' ').replace(/;$/, '').trim();
const tableTail = (value) => {
    const cleaned = normText(value)
        .replace(/\$\{[^}]+\}/g, '')
        .replace(/#[a-z0-9_]+#/g, '')
        .replace(/\.+/g, '.')
        .replace(/^\./, '');
    const parts = cleaned.split('.').filter(Boolean);
    return parts[parts.length - 1] || cleaned;
};
const tailMatches = (left, right) => {
    const a = tableTail(left);
    const b = tableTail(right);
    if (!a || !b) return false;
    return a === b || a.endsWith(`_${b}`) || b.endsWith(`_${a}`) || a.includes(b) || b.includes(a);
};
const hasLogic = (step) => Boolean(cleanText(step?.transformation_logic));
const shortName = (value) => {
    const text = cleanText(value);
    if (!text) return '—';
    const parts = text.split('.').filter(Boolean);
    return parts[parts.length - 1] || text;
};
const uniqueClean = (values = []) => [...new Set((values || []).map(cleanText).filter(Boolean))];
const hasColumnOverlap = (left = [], right = []) => {
    const rightSet = new Set((right || []).map(normText).filter(Boolean));
    return (left || []).some(item => rightSet.has(normText(item)));
};
const stepTargetColumns = (step) => uniqueClean(step?.target_columns || (step?.target_column ? [step.target_column] : []));
const stepSourceColumns = (step) => uniqueClean(step?.source_columns || []);
const groupLineageSteps = (steps = []) => {
    const groups = [];
    const groupMap = new Map();
    (steps || []).forEach((step, originalIndex) => {
        const key = [
            step?.hop_index ?? originalIndex,
            normText(step?.source_table),
            normText(step?.target_table)
        ].join('>');
        if (!groupMap.has(key)) {
            const group = {
                ...step,
                key,
                original_index: originalIndex,
                source_columns: [],
                target_columns: [],
                logic_snippets: [],
                detail_count: 0
            };
            groupMap.set(key, group);
            groups.push(group);
        }
        const group = groupMap.get(key);
        group.detail_count += 1;
        group.source_columns = uniqueClean([...group.source_columns, ...(step?.source_columns || [])]);
        group.target_columns = uniqueClean([...group.target_columns, step?.target_column]);
        if (cleanText(step?.transformation_logic)) {
            group.logic_snippets = uniqueClean([...group.logic_snippets, step.transformation_logic]);
        }
    });
    return groups.map(group => ({
        ...group,
        target_column: group.target_columns[0] || group.target_column || '',
        transformation_logic: group.logic_snippets.join('\n')
    }));
};
const logicSimilarity = (left, right) => {
    const a = normLogic(left);
    const b = normLogic(right);
    if (!a && !b) return 1;
    if (!a || !b) return 0;
    if (a === b) return 1;
    const tokensA = new Set(a.match(/[a-z_][a-z0-9_]*|\d+(?:\.\d+)?|[+\-*/=<>!]+/g) || []);
    const tokensB = new Set(b.match(/[a-z_][a-z0-9_]*|\d+(?:\.\d+)?|[+\-*/=<>!]+/g) || []);
    if (!tokensA.size && !tokensB.size) return 1;
    if (!tokensA.size || !tokensB.size) return 0;
    const intersection = [...tokensA].filter(token => tokensB.has(token)).length;
    const union = new Set([...tokensA, ...tokensB]).size;
    return union ? intersection / union : 0;
};
const stepMatchScore = (source1Step, source2Step) => {
    if (!source1Step || !source2Step) return { score: 0, type: 'missing', reason: 'No comparable hop.' };
    const sameSourceTable = normText(source1Step.source_table) === normText(source2Step.source_table);
    const sameTargetTable = normText(source1Step.target_table) === normText(source2Step.target_table);
    const targetColumnsOverlap = hasColumnOverlap(stepTargetColumns(source1Step), stepTargetColumns(source2Step));
    const sourceColumnsOverlap = hasColumnOverlap(stepSourceColumns(source1Step), stepSourceColumns(source2Step));

    if (sameSourceTable && sameTargetTable && targetColumnsOverlap) {
        return { score: 100, type: 'exact', reason: 'Exact source table, target table, and target variable set.' };
    }
    if (sameSourceTable && sameTargetTable) {
        return { score: 85, type: 'contextual', reason: 'Same table hop, but target variables do not fully overlap.' };
    }
    if (targetColumnsOverlap && tailMatches(source1Step.source_table, source2Step.source_table) && tailMatches(source1Step.target_table, source2Step.target_table)) {
        return { score: 80, type: 'contextual', reason: 'Target variables align through equivalent table aliases.' };
    }
    if (targetColumnsOverlap && tailMatches(source1Step.target_table, source2Step.target_table)) {
        return { score: 70, type: 'contextual', reason: 'Target variable/table aligns, but source context differs.' };
    }
    if (targetColumnsOverlap) {
        return { score: 60, type: 'contextual', reason: 'Target variables overlap across a different table context.' };
    }
    if (sourceColumnsOverlap && (tailMatches(source1Step.source_table, source2Step.source_table) || tailMatches(source1Step.target_table, source2Step.target_table))) {
        return { score: 50, type: 'contextual', reason: 'Source variables overlap in a related hop.' };
    }
    return { score: 0, type: 'missing', reason: 'No exact or contextual hop found.' };
};
const logicStatusForSteps = (source1Step, source2Step) => {
    if (!source1Step && source2Step) {
        return { key: 'missing_source1_hop', tone: 'red', label: 'No CADWm hop', note: 'This CIB Data Refinery hop has no comparable CADWm hop.' };
    }
    if (source1Step && !source2Step) {
        return { key: 'missing_source2_hop', tone: 'red', label: 'No CIB Data Refinery hop', note: 'No exact or contextual CIB Data Refinery hop exists for this CADWm hop.' };
    }
    const s1HasLogic = hasLogic(source1Step);
    const s2HasLogic = hasLogic(source2Step);
    if (!s1HasLogic && !s2HasLogic) {
        return { key: 'missing_both', tone: 'orange', label: 'Logic missing both', note: 'Transformation logic is missing in both sources for this hop.' };
    }
    if (!s1HasLogic) {
        return { key: 'missing_source1', tone: 'orange', label: 'CADWm logic missing', note: 'CADWm has no transformation logic for this hop.' };
    }
    if (!s2HasLogic) {
        return { key: 'missing_source2', tone: 'orange', label: 'CIB Data Refinery logic missing', note: 'CIB Data Refinery has no transformation logic for this matched/contextual hop.' };
    }
    const similarity = logicSimilarity(source1Step.transformation_logic, source2Step.transformation_logic);
    if (similarity >= 0.98) {
        return { key: 'exact', tone: 'green', label: 'Logic exact', note: 'Transformation logic is effectively identical.' };
    }
    if (similarity >= 0.65) {
        return { key: 'partial', tone: 'amber', label: 'Logic partial', note: 'Transformation logic overlaps but appears incomplete or changed.' };
    }
    return { key: 'different', tone: 'red', label: 'Logic differs', note: 'Transformation logic is materially different or incomplete.' };
};
const buildStepAlignments = (comparison) => {
    const source1Steps = groupLineageSteps(comparison?.workflow_steps || []);
    const source2Steps = groupLineageSteps(comparison?.reference_steps || []);
    const usedSource2 = new Set();
    const rows = source1Steps.map((source1Step, source1Index) => {
        let best = null;
        source2Steps.forEach((source2Step, source2Index) => {
            if (usedSource2.has(source2Index)) return;
            const match = stepMatchScore(source1Step, source2Step);
            if (!best || match.score > best.match.score) {
                best = { source2Step, source2Index, match };
            }
        });
        const chosen = best && best.match.score > 0 ? best : null;
        if (chosen) usedSource2.add(chosen.source2Index);
        const source2Step = chosen?.source2Step || null;
        return {
            key: `s1-${source1Index}`,
            source1Step,
            source2Step,
            source1Index,
            source2Index: chosen?.source2Index ?? null,
            match: chosen?.match || { score: 0, type: 'missing', reason: 'No exact or contextual CIB Data Refinery hop found.' },
            logic: logicStatusForSteps(source1Step, source2Step)
        };
    });

    source2Steps.forEach((source2Step, source2Index) => {
        if (usedSource2.has(source2Index)) return;
        rows.push({
            key: `s2-${source2Index}`,
            source1Step: null,
            source2Step,
            source1Index: null,
            source2Index,
            match: { score: 0, type: 'source2_only', reason: 'CIB Data Refinery has an extra hop with no CADWm counterpart.' },
            logic: logicStatusForSteps(null, source2Step)
        });
    });
    return rows;
};
const buildComparisonWriteup = (comparison, alignments) => {
    const variable = comparison?.variable_name || 'this variable';
    const exact = alignments.filter(item => item.match.type === 'exact').length;
    const contextual = alignments.filter(item => item.match.type === 'contextual').length;
    const missingSource2 = alignments.filter(item => item.source1Step && !item.source2Step).length;
    const source2Only = alignments.filter(item => !item.source1Step && item.source2Step).length;
    const missingLogicSource2 = alignments.filter(item => item.source1Step && item.source2Step && item.logic.key === 'missing_source2').length;
    const differingLogic = alignments.filter(item => ['different', 'partial'].includes(item.logic.key)).length;
    const source1HopCount = alignments.filter(item => item.source1Step).length;
    const source2HopCount = alignments.filter(item => item.source2Step).length;
    const source1DetailRows = comparison?.workflow_steps?.length || 0;
    const source2DetailRows = comparison?.reference_steps?.length || 0;
    const notes = [
        `CADWm traces ${source1HopCount} grouped hop segment${source1HopCount === 1 ? '' : 's'} from ${source1DetailRows} column detail row${source1DetailRows === 1 ? '' : 's'} across ${comparison?.workflow_lineage_depth || 0} hop level${(comparison?.workflow_lineage_depth || 0) === 1 ? '' : 's'}; CIB Data Refinery traces ${source2HopCount} grouped hop segment${source2HopCount === 1 ? '' : 's'} from ${source2DetailRows} column detail row${source2DetailRows === 1 ? '' : 's'} across ${comparison?.reference_lineage_depth || 0} hop level${(comparison?.reference_lineage_depth || 0) === 1 ? '' : 's'}.`,
        `${exact} exact hop match${exact === 1 ? '' : 'es'} and ${contextual} contextual hop match${contextual === 1 ? '' : 'es'} were found.`
    ];
    if (missingSource2) notes.push(`${missingSource2} CADWm hop${missingSource2 === 1 ? '' : 's'} have no exact or contextual CIB Data Refinery counterpart.`);
    if (source2Only) notes.push(`${source2Only} CIB Data Refinery hop${source2Only === 1 ? '' : 's'} are extra or follow a different path.`);
    if (missingLogicSource2) notes.push(`CIB Data Refinery is missing transformation logic on ${missingLogicSource2} matched/contextual hop${missingLogicSource2 === 1 ? '' : 's'}.`);
    if (differingLogic) notes.push(`${differingLogic} matched/contextual hop${differingLogic === 1 ? '' : 's'} have different or incomplete transformation logic.`);
    if (comparison?.upliftment_needed) {
        notes.push(`${variable} is not aligned until the missing/contextual CIB Data Refinery lineage and logic are reconciled.`);
    } else {
        notes.push(`${variable} is aligned within the current comparison thresholds.`);
    }
    return notes.join(' ');
};
const RAIL_LABEL_WIDTH = 76;
const RAIL_COLUMN_WIDTH = 252;
const railGridStyle = (count) => ({
    gridTemplateColumns: `repeat(${count}, ${RAIL_COLUMN_WIDTH}px)`
});

// ─── Report Summary Components ───
function ScoreTile({ label, value, icon: Icon, suffix = '%', tone = 'blue' }) {
    const toneClass = tone === 'orange'
        ? 'border-orange-500/30 bg-orange-500/10 text-orange-200'
        : tone === 'emerald'
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
            : tone === 'purple'
                ? 'border-purple-500/30 bg-purple-500/10 text-purple-200'
                : 'border-blue-500/30 bg-blue-500/10 text-blue-200';
    const displayValue = typeof value === 'number' ? value.toFixed(suffix === '%' ? 0 : 0) : value;
    return (
        <div className={`rounded-lg border p-3 ${toneClass}`}>
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider opacity-75">
                {Icon && <Icon className="w-3.5 h-3.5" />}
                <span>{label}</span>
            </div>
            <div className="mt-2 text-2xl font-semibold text-gray-100">
                {displayValue}<span className="text-sm text-gray-500">{suffix}</span>
            </div>
        </div>
    );
}

function PipelineStatus({ steps = [] }) {
    if (!steps.length) return null;
    return (
        <div className="rounded-xl border border-gray-700 bg-gray-800/40 p-4">
            <div className="text-xs text-gray-400 uppercase tracking-wider mb-3">Gap Analysis Flow</div>
            <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2">
                {steps.map(step => {
                    const statusClass = step.status === 'completed'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : step.status === 'failed'
                            ? 'border-red-500/30 bg-red-500/10 text-red-200'
                            : step.status === 'running'
                                ? 'border-blue-500/30 bg-blue-500/10 text-blue-200'
                                : 'border-gray-700 bg-gray-900/60 text-gray-500';
                    return (
                        <div key={step.key} className={`rounded-lg border px-3 py-2 ${statusClass}`} title={step.detail || step.label}>
                            <div className="flex items-center gap-2 text-xs font-medium">
                                {step.status === 'completed' ? <CheckCircle2 className="w-3.5 h-3.5" /> :
                                    step.status === 'failed' ? <XCircle className="w-3.5 h-3.5" /> :
                                        step.status === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> :
                                            <div className="w-3.5 h-3.5 rounded-full border border-current opacity-40" />}
                                <span className="truncate">{step.label}</span>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function SourceSetupSummary({ selectedWorkflow, referenceFile, source1MetadataFile, source2MetadataFile, onEdit }) {
    return (
        <div className="rounded-xl border border-gray-700 bg-gray-800/35 p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 text-sm">
                <span className="px-2 py-1 rounded-md bg-blue-500/10 text-blue-200 border border-blue-500/25 truncate">
                    CADWm: {selectedWorkflow || 'Workflow'}
                </span>
                <span className="px-2 py-1 rounded-md bg-purple-500/10 text-purple-200 border border-purple-500/25 truncate">
                    CIB Data Refinery: {referenceFile?.name || 'Reference'}
                </span>
                {source1MetadataFile && (
                    <span className="px-2 py-1 rounded-md bg-gray-700/50 text-gray-300 border border-gray-600 truncate">
                        CADWm definitions: {source1MetadataFile.name}
                    </span>
                )}
                {source2MetadataFile && (
                    <span className="px-2 py-1 rounded-md bg-gray-700/50 text-gray-300 border border-gray-600 truncate">
                        CIB Data Refinery definitions: {source2MetadataFile.name}
                    </span>
                )}
            </div>
            <button
                onClick={onEdit}
                className="px-3 py-1.5 rounded-lg text-xs text-gray-300 border border-gray-700 hover:border-gray-500 hover:text-white transition-colors"
            >
                Edit Sources
            </button>
        </div>
    );
}

function HopStepCard({ step, side, index }) {
    const isSource1 = side === 'source1';
    const tone = isSource1 ? 'blue' : 'purple';
    if (!step) {
        return (
            <div className="min-h-[126px] rounded-lg border border-dashed border-red-500/30 bg-red-500/5 p-3 flex items-center">
                <div>
                    <div className="text-[10px] uppercase tracking-wider text-red-300">Missing hop</div>
                    <div className="mt-2 text-sm text-red-100">No exact or contextual hop exists on this side.</div>
                </div>
            </div>
        );
    }
    const toneClass = tone === 'blue'
        ? 'border-blue-500/25 bg-blue-500/5 text-blue-200'
        : 'border-purple-500/25 bg-purple-500/5 text-purple-200';
    const logicMissing = !hasLogic(step);
    return (
        <div className={`min-h-[126px] rounded-lg border p-3 ${toneClass}`}>
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider opacity-70">
                        {isSource1 ? 'CADWm' : 'CIB Data Refinery'} hop {index !== null && index !== undefined ? index + 1 : ''}
                    </div>
                    <div className="mt-1 text-xs text-gray-300 break-words">
                        <span className="font-semibold text-gray-100">{shortName(step.source_table)}</span>
                        <ArrowRight className="inline w-3 h-3 mx-1 text-gray-500" />
                        <span className="font-semibold text-gray-100">{shortName(step.target_table)}</span>
                    </div>
                </div>
                <span className="shrink-0 rounded-md bg-gray-950/40 px-1.5 py-0.5 text-[10px] text-gray-400">
                    {step.detail_count > 1 ? `${step.detail_count} cols` : `L${step.hop_index ?? 0}`}
                </span>
            </div>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div>
                    <div className="text-gray-500 uppercase tracking-wider">Targets</div>
                    <div className="mt-0.5 text-gray-200 break-words">{stepTargetColumns(step).join(', ') || '—'}</div>
                </div>
                <div>
                    <div className="text-gray-500 uppercase tracking-wider">Sources</div>
                    <div className="mt-0.5 text-gray-300 break-words">{stepSourceColumns(step).join(', ') || '—'}</div>
                </div>
            </div>
            <div className={`mt-2 rounded-md border px-2 py-1.5 text-[11px] ${
                logicMissing
                    ? 'border-orange-500/25 bg-orange-500/10 text-orange-200'
                    : 'border-gray-700 bg-gray-950/50 text-gray-300'
            }`}>
                {logicMissing ? 'Transformation logic missing' : step.transformation_logic}
            </div>
        </div>
    );
}

function MatchConnector({ match, logic }) {
    const matchClass = match.type === 'exact'
        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
        : match.type === 'contextual'
            ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
            : 'border-red-500/35 bg-red-500/10 text-red-200';
    const logicClass = logic.tone === 'green'
        ? 'text-emerald-300'
        : logic.tone === 'red'
            ? 'text-red-300'
            : 'text-orange-300';
    return (
        <div className="h-full min-h-[126px] flex flex-col items-center justify-center gap-2">
            <div className="w-full flex items-center gap-2">
                <div className={`h-px flex-1 ${match.type === 'exact' ? 'bg-emerald-500/50' : match.type === 'contextual' ? 'bg-amber-500/50 border-t border-dashed border-amber-400/70' : 'bg-red-500/40 border-t border-dashed border-red-400/70'}`} />
                <span className={`rounded-full border px-2 py-1 text-[10px] font-semibold uppercase tracking-wider ${matchClass}`}>
                    {match.type === 'exact' ? 'Exact' : match.type === 'contextual' ? 'Context' : match.type === 'source2_only' ? 'S2 only' : 'Missing'}
                </span>
                <div className={`h-px flex-1 ${match.type === 'exact' ? 'bg-emerald-500/50' : match.type === 'contextual' ? 'bg-amber-500/50 border-t border-dashed border-amber-400/70' : 'bg-red-500/40 border-t border-dashed border-red-400/70'}`} />
            </div>

            <div className={`text-center text-[11px] leading-snug ${logicClass}`} title={logic.note}>
                {logic.label}
            </div>
        </div>
    );
}

function RailSegment({ alignment, side, slotIndex }) {
    const step = side === 'source1' ? alignment.source1Step : alignment.source2Step;
    const isSource1 = side === 'source1';
    const missing = !step;
    const statusClass = missing
        ? 'border-red-500/30 bg-red-500/5 text-red-200 border-dashed'
        : alignment.match.type === 'exact'
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
            : alignment.match.type === 'contextual'
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                : isSource1
                    ? 'border-blue-500/30 bg-blue-500/10 text-blue-100'
                    : 'border-purple-500/30 bg-purple-500/10 text-purple-100';
    const badgeClass = missing
        ? 'bg-red-500/15 text-red-200 border-red-500/25'
        : isSource1
            ? 'bg-blue-500/15 text-blue-200 border-blue-500/25'
            : 'bg-purple-500/15 text-purple-200 border-purple-500/25';
    return (
        <div className={`h-[88px] min-w-0 overflow-hidden rounded-lg border px-3 py-2 ${statusClass}`}>
            <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[10px] uppercase tracking-wider opacity-75">
                    {missing ? 'No hop' : `Hop ${step.hop_index ?? slotIndex + 1}`}
                </span>
                <span className={`rounded-md border px-1.5 py-0.5 text-[10px] ${badgeClass}`}>
                    {isSource1 ? 'CADWm' : 'CIB DR'}
                </span>
            </div>
            <div className="mt-1 flex min-h-8 min-w-0 items-center text-xs font-semibold leading-snug text-gray-100">
                {missing ? (
                    <span className="min-w-0 truncate">No exact/contextual counterpart</span>
                ) : (
                    <>
                        <span className="min-w-0 flex-1 truncate" title={step.source_table}>{shortName(step.source_table)}</span>
                        <ArrowRight className="mx-1 h-3 w-3 flex-shrink-0 text-gray-500" />
                        <span className="min-w-0 flex-1 truncate" title={step.target_table}>{shortName(step.target_table)}</span>
                    </>
                )}
            </div>
            <div className="mt-1 truncate text-[11px] text-gray-400" title={missing ? '' : stepTargetColumns(step).join(', ')}>
                {missing ? 'Gap in this lineage path' : stepTargetColumns(step).join(', ') || 'No target column'}
            </div>
        </div>
    );
}

function RailRowLabel({ label, tone = 'gray', tall = false }) {
    const toneClass = tone === 'blue'
        ? 'text-blue-300'
        : tone === 'purple'
            ? 'text-purple-300'
            : 'text-gray-500';
    return (
        <div
            className={`flex items-center rounded-md border border-gray-800 bg-gray-900/70 px-2 text-[10px] uppercase tracking-wider ${toneClass} ${tall ? 'h-[88px]' : 'h-8'}`}
            style={{ width: RAIL_LABEL_WIDTH }}
        >
            {label}
        </div>
    );
}

function RailMatchCell({ alignment }) {
    const score = alignment.match.score || 0;
    const badgeClass = alignment.match.type === 'exact'
        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
        : alignment.match.type === 'contextual'
            ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
            : 'border-red-500/35 bg-red-500/10 text-red-200';
    const lineClass = alignment.match.type === 'exact'
        ? 'bg-emerald-400/50'
        : alignment.match.type === 'contextual'
            ? 'border-t border-dashed border-amber-300/70'
            : 'border-t border-dashed border-red-300/70';
    const label = alignment.match.type === 'contextual'
        ? 'context'
        : alignment.match.type === 'source2_only'
            ? 'S2 only'
            : alignment.match.type;
    return (
        <div className="relative flex h-8 min-w-0 items-center justify-center overflow-hidden">
            <div className={`absolute left-0 right-0 top-1/2 h-px ${lineClass}`} />
            <div className={`relative z-10 max-w-full truncate rounded-full border px-3 py-1 text-center text-[11px] font-semibold uppercase tracking-wider ${badgeClass}`} title={`${alignment.match.reason} ${alignment.logic.note}`}>
                {score >= 90 ? 'Aligned' : score >= 50 ? 'Partial' : score > 0 ? 'Low' : 'Gap'} {label}
            </div>
        </div>
    );
}

function DualLineageRoadmap({ alignments }) {
    return (
        <div className="rounded-xl border border-gray-700 bg-gray-950/35 p-3">
            <div className="grid max-w-full grid-cols-[76px_minmax(0,1fr)] gap-x-3">
                <div className="grid gap-y-2">
                    <RailRowLabel label="CADWm" tone="blue" tall />
                    <RailRowLabel label="Match" />
                    <RailRowLabel label="CIB DR" tone="purple" tall />
                </div>
                <div className="min-w-0 overflow-x-auto overscroll-x-contain pb-3">
                    <div className="grid min-w-max gap-x-4 gap-y-2" style={railGridStyle(alignments.length)}>
                        {alignments.map((alignment, idx) => (
                            <RailSegment key={`source1-${alignment.key}`} alignment={alignment} side="source1" slotIndex={idx} />
                        ))}
                        {alignments.map(alignment => (
                            <RailMatchCell key={`match-${alignment.key}`} alignment={alignment} />
                        ))}
                        {alignments.map((alignment, idx) => (
                            <RailSegment key={`source2-${alignment.key}`} alignment={alignment} side="source2" slotIndex={idx} />
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

function LineageComparisonRail({ comparison }) {
    const alignments = useMemo(() => buildStepAlignments(comparison), [comparison]);
    const writeup = useMemo(() => buildComparisonWriteup(comparison, alignments), [comparison, alignments]);
    const exactCount = alignments.filter(item => item.match.type === 'exact').length;
    const contextualCount = alignments.filter(item => item.match.type === 'contextual').length;
    const missingCount = alignments.filter(item => item.match.type === 'missing' || item.match.type === 'source2_only').length;

    if (!alignments.length) return null;
    return (
        <div className="rounded-xl border border-gray-700 bg-gray-900/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <div className="text-sm font-semibold text-gray-100 flex items-center gap-2">
                        <GitCompareArrows className="w-4 h-4 text-indigo-300" />
                        Hop-by-Hop Alignment
                    </div>
                    <div className="mt-1 text-xs text-gray-500">CADWm and CIB Data Refinery lineage are compared hop by hop, including contextual alias continuation.</div>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                    <span className="px-2 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-200">{exactCount} exact</span>
                    <span className="px-2 py-1 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-200">{contextualCount} contextual</span>
                    <span className="px-2 py-1 rounded-md border border-red-500/30 bg-red-500/10 text-red-200">{missingCount} missing/extra</span>
                </div>
            </div>

            <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/10 p-3 text-xs text-indigo-100 leading-relaxed">
                {writeup}
            </div>

            <DualLineageRoadmap alignments={alignments} />

            <div className="hidden lg:grid grid-cols-[minmax(0,1fr)_128px_minmax(0,1fr)] gap-3 text-[10px] uppercase tracking-wider text-gray-500 px-1">
                <div>CADWm lineage</div>
                <div className="text-center">Match</div>
                <div>CIB Data Refinery lineage</div>
            </div>
            <div className="space-y-3">
                {alignments.map(item => (
                    <div key={item.key} className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_128px_minmax(0,1fr)] gap-3 items-stretch">
                        <HopStepCard step={item.source1Step} side="source1" index={item.source1Index} />
                        <MatchConnector match={item.match} logic={item.logic} />
                        <HopStepCard step={item.source2Step} side="source2" index={item.source2Index} />
                    </div>
                ))}
            </div>
        </div>
    );
}

function VariableLineageDetailPanel({ comparison }) {
    if (!comparison) return null;
    const chainBlock = (title, chain, tone) => {
        const toneClass = tone === 'blue' ? 'text-blue-300' : 'text-purple-300';
        return (
            <div className="min-w-0">
                <div className={`text-xs uppercase tracking-wider mb-2 ${toneClass}`}>{title}</div>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-gray-700 bg-gray-950/60 p-3 text-xs text-gray-300 leading-relaxed">
                    {chain || 'No lineage logic available.'}
                </pre>
            </div>
        );
    };
    return (
        <div className="bg-gray-800/50 rounded-lg border border-gray-700 p-4 mt-2 space-y-3 animate-in slide-in-from-top-2 duration-200">
            <LineageComparisonRail comparison={comparison} />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {chainBlock('CADWm Full Logic', comparison.workflow_logic_chain, 'blue')}
                {chainBlock('CIB Data Refinery Full Logic', comparison.reference_logic_chain, 'purple')}
            </div>
            
            {(comparison.workflow_lineage_depth > 0 || comparison.reference_lineage_depth > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                        <div className="text-gray-500 uppercase tracking-wider">CADWm Depth</div>
                        <div className="mt-1 text-gray-300 font-medium">
                            {comparison.workflow_lineage_depth || 0} levels
                        </div>
                    </div>
                    <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                        <div className="text-gray-500 uppercase tracking-wider">CIB Data Refinery Depth</div>
                        <div className="mt-1 text-gray-300 font-medium">
                            {comparison.reference_lineage_depth || 0} levels
                        </div>
                    </div>
                    {comparison.depth_observation && (
                        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
                            <div className="text-amber-500/80 uppercase tracking-wider">Depth Observation</div>
                            <div className="mt-1 text-amber-200/90">{comparison.depth_observation}</div>
                        </div>
                    )}
                </div>
            )}

            {(comparison.variable_definition || comparison.workflow_layer_names?.length > 0 || comparison.reference_layer_names?.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3 md:col-span-1">
                        <div className="text-gray-500 uppercase tracking-wider">Variable Definition</div>
                        <div className="mt-1 text-gray-300">{comparison.variable_definition || '—'}</div>
                    </div>
                    <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                        <div className="text-gray-500 uppercase tracking-wider">CADWm Layers</div>
                        <div className="mt-1 text-gray-300">{comparison.workflow_layer_names?.join(' → ') || '—'}</div>
                    </div>
                    <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                        <div className="text-gray-500 uppercase tracking-wider">CIB Data Refinery Layers</div>
                        <div className="mt-1 text-gray-300">{comparison.reference_layer_names?.join(' → ') || '—'}</div>
                    </div>
                </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                    <div className="text-gray-500 uppercase tracking-wider">CADWm Targets</div>
                    <div className="mt-1 text-gray-300">{comparison.workflow_target_tables?.join(', ') || '—'}</div>
                </div>
                <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                    <div className="text-gray-500 uppercase tracking-wider">CIB Data Refinery Targets</div>
                    <div className="mt-1 text-gray-300">{comparison.reference_target_tables?.join(', ') || '—'}</div>
                </div>
                <div className="rounded-lg border border-gray-700 bg-gray-900/50 p-3">
                    <div className="text-gray-500 uppercase tracking-wider">Review Note</div>
                    <div className="mt-1 text-gray-300">
                        {comparison.upliftment_note || comparison.structure_note || comparison.layer_observation || 'No upliftment required.'}
                    </div>
                </div>
            </div>
            {comparison.semantic_explanation && (
                <div className="text-xs text-gray-400 border border-indigo-500/20 bg-indigo-500/10 rounded-lg p-3">
                    {comparison.semantic_explanation}
                </div>
            )}
        </div>
    );
}

function VariableLineageTable({ comparisons = [], expandedVariables, toggleVariable }) {
    if (!comparisons.length) return null;
    return (
        <div className="bg-gray-800/30 rounded-xl border border-gray-700 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-700 bg-gray-800/40">
                <h3 className="text-sm font-semibold text-gray-200 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-400" /> Variable Lineage Comparison
                </h3>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="bg-gray-800/60 text-gray-400 border-b border-gray-700">
                            <th className="text-left py-3 px-4 font-medium w-10">#</th>
                            <th className="text-left py-3 px-4 font-medium">Variable</th>
                            <th className="text-center py-3 px-4 font-medium">Matched</th>
                            <th className="text-center py-3 px-4 font-medium">Full Logic Match</th>
                            <th className="text-center py-3 px-4 font-medium">Structure Match</th>
                            <th className="text-center py-3 px-4 font-medium">Upliftment</th>
                        </tr>
                    </thead>
                    <tbody>
                        {comparisons.map((comp, idx) => {
                            const matched = comp.workflow_present && comp.reference_present;
                            return (
                                <React.Fragment key={`${comp.variable_name}-${idx}`}>
                                    <tr className="border-b border-gray-800 hover:bg-gray-800/30 cursor-pointer transition-colors"
                                        onClick={() => toggleVariable(idx)}>
                                        <td className="py-3 px-4 text-gray-500">
                                            <div className="flex items-center gap-1.5">
                                                {expandedVariables.has(idx) ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                                {idx + 1}
                                            </div>
                                        </td>
                                        <td className="py-3 px-4">
                                            <div className="font-medium text-gray-100">{comp.variable_name || '—'}</div>
                                            {comp.workflow_variable_name && comp.reference_variable_name && comp.workflow_variable_name !== comp.reference_variable_name && (
                                                <div className="text-[11px] text-gray-500 mt-0.5">
                                                    {comp.workflow_variable_name} ↔ {comp.reference_variable_name}
                                                </div>
                                            )}
                                            {comp.structure_note && !comp.upliftment_needed && (
                                                <div className="text-[11px] text-gray-500 mt-0.5">Hop structure differs, logic is acceptable</div>
                                            )}
                            {comp.layer_observation && !comp.upliftment_needed && (
                                <div className="text-[11px] text-gray-500 mt-0.5">Layer path differs, observation only</div>
                            )}
                                        </td>
                                        <td className="py-3 px-4 text-center">
                                            {matched ? (
                                                <CheckCircle2 className="w-4 h-4 text-emerald-400 mx-auto" />
                                            ) : comp.workflow_present ? (
                                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/20">CADWm only</span>
                                            ) : (
                                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/20">CIB Data Refinery only</span>
                                            )}
                                        </td>
                                        <td className="py-3 px-4 text-center">
                                            {matched ? (
                                                <div className="flex items-center justify-center gap-2">
                                                    <div className="w-16 h-1.5 rounded-full bg-gray-700 overflow-hidden">
                                                        <div className={`h-full rounded-full ${matchBarColor(comp.logic_match_pct || 0)}`}
                                                            style={{ width: `${comp.logic_match_pct || 0}%`, transition: 'width 0.5s' }} />
                                                    </div>
                                                    <span className={`text-xs font-bold ${matchColor(comp.logic_match_pct || 0)}`}>
                                                        {(comp.logic_match_pct || 0) >= 90 ? 'Aligned' : (comp.logic_match_pct || 0) >= 50 ? 'Partial' : (comp.logic_match_pct || 0) > 0 ? 'Low' : 'Gap'}
                                                    </span>
                                                </div>
                                            ) : <span className="text-gray-600">—</span>}
                                        </td>
                                        <td className="py-3 px-4 text-center">
                                            {matched ? (
                                                <span className={`text-xs font-bold ${matchColor(comp.structure_match_pct || 0)}`}>
                                                    {(comp.structure_match_pct || 0) >= 90 ? 'Aligned' : (comp.structure_match_pct || 0) >= 50 ? 'Partial' : (comp.structure_match_pct || 0) > 0 ? 'Low' : 'Gap'}
                                                </span>
                                            ) : <span className="text-gray-600">—</span>}
                                        </td>
                                        <td className="py-3 px-4 text-center">
                                            {comp.upliftment_needed ? (
                                                <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-300 border border-orange-500/25">
                                                    <AlertTriangle className="w-3 h-3" /> Required
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                                                    <CheckCircle2 className="w-3 h-3" /> No
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                    {expandedVariables.has(idx) && (
                                        <tr>
                                            <td colSpan={6} className="px-4 pb-3">
                                                <VariableLineageDetailPanel comparison={comp} />
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

// ─── Lineage Tree Node ───
function LineageTreeNode({ hop, side, depth = 0 }) {
    const [expanded, setExpanded] = useState(depth < 2);
    const hasColumns = hop.target_columns && hop.target_columns.length > 0;
    const sideColor = side === 'workflow' ? 'border-blue-500/40' : 'border-purple-500/40';
    const sideLabel = side === 'workflow' ? 'bg-blue-500/20 text-blue-300' : 'bg-purple-500/20 text-purple-300';

    return (
        <div
            className={`${depth > 0 ? 'border-l-2 ' + sideColor : ''} pl-3 py-1`}
            style={{ marginLeft: depth > 0 ? Math.min(depth, 4) * 12 : 0 }}
        >
            <div className="flex items-center gap-2 cursor-pointer group" onClick={() => setExpanded(!expanded)}>
                {hasColumns ? (
                    expanded ? <ChevronDown className="w-3.5 h-3.5 text-gray-400" /> : <ChevronRight className="w-3.5 h-3.5 text-gray-400" />
                ) : <div className="w-3.5" />}
                <div className="flex items-center gap-1.5 text-sm">
                    <span className="text-gray-300 font-medium">{hop.source_table}</span>
                    <ArrowRight className="w-3 h-3 text-gray-500" />
                    <span className="text-gray-100 font-semibold">{hop.target_table}</span>
                </div>
                <span className={`px-1.5 py-0.5 text-[10px] rounded-full ${sideLabel}`}>
                    {side}
                </span>
            </div>
            {expanded && hasColumns && (
                <div className="ml-5 mt-1 space-y-0.5">
                    {hop.target_columns.map((col, i) => (
                        <div key={i} className="flex items-center gap-2 text-xs text-gray-400 py-0.5">
                            <div className="w-1.5 h-1.5 rounded-full bg-gray-600" />
                            <span className="text-gray-300">{col}</span>
                            {hop.transformation_logic?.[col] && (
                                <span className="text-gray-500 truncate max-w-xs" title={hop.transformation_logic[col]}>
                                    → {hop.transformation_logic[col]}
                                </span>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Hop Detail Panel ───
function HopDetailPanel({ comparison }) {
    if (!comparison) return null;
    return (
        <div className="bg-gray-800/50 rounded-lg border border-gray-700 p-4 mt-2 space-y-3 animate-in slide-in-from-top-2 duration-200">
            {/* Tables */}
            <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                    <span className="text-gray-500 text-xs uppercase tracking-wider">Workflow Hop</span>
                    <div className="flex items-center gap-1.5 mt-1">
                        <span className="text-blue-300">{comparison.source_table_a || '—'}</span>
                        <ArrowRight className="w-3 h-3 text-gray-500" />
                        <span className="text-blue-200 font-semibold">{comparison.target_table_a || '—'}</span>
                    </div>
                </div>
                <div>
                    <span className="text-gray-500 text-xs uppercase tracking-wider">Reference Hop</span>
                    <div className="flex items-center gap-1.5 mt-1">
                        <span className="text-purple-300">{comparison.source_table_b || '—'}</span>
                        <ArrowRight className="w-3 h-3 text-gray-500" />
                        <span className="text-purple-200 font-semibold">{comparison.target_table_b || '—'}</span>
                    </div>
                </div>
            </div>

            {/* Column-by-column diff */}
            {comparison.alignment_reason && (
                <div className="flex items-center gap-2 text-xs text-gray-400">
                    <span className="text-gray-500 uppercase tracking-wider">Alignment</span>
                    <span>{comparison.alignment_reason}</span>
                    {comparison.alignment_confidence_pct > 0 && (
                        <span className={`font-semibold ${matchColor(comparison.alignment_confidence_pct)}`}>
                            {comparison.alignment_confidence_pct.toFixed(0)}%
                        </span>
                    )}
                </div>
            )}

            {/* Column-by-column diff */}
            {comparison.column_details && comparison.column_details.length > 0 && (
                <div className="space-y-1">
                    <span className="text-gray-400 text-xs uppercase tracking-wider">Column-Level Comparison</span>
                    <div className="bg-gray-900/50 rounded-lg overflow-hidden">
                        <table className="w-full text-xs">
                            <thead>
                                <tr className="text-gray-500 border-b border-gray-700">
                                    <th className="text-left py-2 px-3 font-medium">Column</th>
                                    <th className="text-left py-2 px-3 font-medium">Workflow Logic</th>
                                    <th className="text-left py-2 px-3 font-medium">Reference Logic</th>
                                    <th className="text-center py-2 px-3 font-medium">Match</th>
                                    <th className="text-left py-2 px-3 font-medium">Method</th>
                                </tr>
                            </thead>
                            <tbody>
                                {comparison.column_details.map((detail, i) => (
                                    <tr key={i} className="border-b border-gray-800 hover:bg-gray-800/30">
                                        <td className="py-2 px-3 text-gray-200 font-medium">{detail.target_column}</td>
                                        <td className="py-2 px-3 text-gray-400 max-w-[200px] truncate" title={detail.logic_a}>{detail.logic_a || '—'}</td>
                                        <td className="py-2 px-3 text-gray-400 max-w-[200px] truncate" title={detail.logic_b}>{detail.logic_b || '—'}</td>
                                        <td className="py-2 px-3 text-center">
                                            <span className={`font-bold ${matchColor(detail.logic_match_score * 100)}`}>
                                                {(detail.logic_match_score * 100).toFixed(0)}%
                                            </span>
                                        </td>
                                        <td className="py-2 px-3 text-gray-500">{detail.logic_match_method}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Columns only in one side */}
            {(comparison.columns_only_in_a?.length > 0 || comparison.columns_only_in_b?.length > 0) && (
                <div className="grid grid-cols-2 gap-4">
                    {comparison.columns_only_in_a?.length > 0 && (
                        <div>
                            <span className="text-blue-400/70 text-xs">Only in Workflow ({comparison.columns_only_in_a.length})</span>
                            <div className="flex flex-wrap gap-1 mt-1">
                                {comparison.columns_only_in_a.map((col, i) => (
                                    <span key={i} className="px-1.5 py-0.5 text-[10px] rounded bg-blue-500/15 text-blue-300 border border-blue-500/20">{col}</span>
                                ))}
                            </div>
                        </div>
                    )}
                    {comparison.columns_only_in_b?.length > 0 && (
                        <div>
                            <span className="text-purple-400/70 text-xs">Only in Reference ({comparison.columns_only_in_b.length})</span>
                            <div className="flex flex-wrap gap-1 mt-1">
                                {comparison.columns_only_in_b.map((col, i) => (
                                    <span key={i} className="px-1.5 py-0.5 text-[10px] rounded bg-purple-500/15 text-purple-300 border border-purple-500/20">{col}</span>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Hop review notes */}
            {comparison.upliftment_items?.length > 0 && (
                <div>
                    <span className="text-orange-400/70 text-xs uppercase tracking-wider flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Hop Review Notes
                    </span>
                    <ul className="mt-1 space-y-0.5">
                        {comparison.upliftment_items.map((item, i) => (
                            <li key={i} className="text-xs text-orange-300/80 pl-3 relative before:content-['•'] before:absolute before:left-0 before:text-orange-500">
                                {item}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

// ─── Source Preview Components ───
function PreviewBox({ title, icon: Icon, children, emptyText, isLoading = false, error = '', className = '', bodyClassName = '' }) {
    return (
        <div className={`rounded-lg border border-gray-700 bg-gray-900/50 p-3 ${className}`}>
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gray-500 mb-2">
                {Icon && <Icon className="w-3.5 h-3.5" />}
                {title}
            </div>
            {isLoading ? (
                <div className="h-20 flex items-center justify-center text-xs text-gray-500 gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Loading preview
                </div>
            ) : error ? (
                <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-md p-2">{error}</div>
            ) : children || (
                <div className={`flex items-center justify-center text-xs text-gray-600 text-center ${bodyClassName || 'min-h-20'}`}>{emptyText}</div>
            )}
        </div>
    );
}

function SourcePanel({ title, icon, tone, children }) {
    const SourceIcon = icon;
    const toneClass = tone === 'blue' ? 'text-blue-300' : 'text-purple-300';
    return (
        <section className="rounded-xl border border-gray-700 bg-gray-800/30 p-4 min-w-0 h-full flex flex-col gap-3">
            <div className="flex items-center gap-2">
                <SourceIcon className={`w-4 h-4 ${toneClass}`} />
                <h3 className="text-sm font-semibold text-gray-100">{title}</h3>
            </div>
            {children}
        </section>
    );
}

function GraphicalTreePreview({ hops, tone = 'blue' }) {
    if (!hops.length) return null;
    const accent = tone === 'purple'
        ? {
            line: 'bg-purple-500/35',
            dot: 'border-purple-300 bg-purple-500/20',
            card: 'border-purple-500/25 bg-purple-500/[0.07] hover:bg-purple-500/10',
            source: 'text-purple-200',
            target: 'text-gray-100',
            arrow: 'text-purple-300'
        }
        : {
            line: 'bg-blue-500/35',
            dot: 'border-blue-300 bg-blue-500/20',
            card: 'border-blue-500/25 bg-blue-500/[0.07] hover:bg-blue-500/10',
            source: 'text-blue-200',
            target: 'text-gray-100',
            arrow: 'text-blue-300'
        };
    return (
        <div className="max-h-48 overflow-auto pr-2">
            {hops.map((hop, idx) => (
                <div key={`${hop.source}-${hop.target}-${idx}`} className="relative pl-5 pb-3 last:pb-0">
                    {idx < hops.length - 1 && (
                        <div className={`absolute left-[7px] top-4 bottom-0 w-px ${accent.line}`} />
                    )}
                    <div className={`absolute left-0 top-1.5 w-3.5 h-3.5 rounded-full border ${accent.dot}`} />
                    <div className={`rounded-md border px-3 py-2 min-w-0 transition-colors ${accent.card}`}>
                        <div className="flex items-center gap-2 min-w-0 text-xs">
                            <span className={`truncate font-medium ${accent.source}`} title={hop.source}>{hop.source}</span>
                            <ArrowRight className={`w-3 h-3 flex-shrink-0 ${accent.arrow}`} />
                            <span className={`truncate font-semibold ${accent.target}`} title={hop.target}>{hop.target}</span>
                        </div>
                    </div>
                </div>
            ))}
        </div>
    );
}

// ─── Reference File Uploader ───
function ReferenceUploader({ onFileSelect, selectedFile, referenceFormat, setReferenceFormat, onFileText }) {
    const fileInputRef = useRef(null);
    const [isDragOver, setIsDragOver] = useState(false);

    const handleFile = useCallback((file) => {
        if (!file) return;
        const ext = file.name.split('.').pop()?.toLowerCase();
        if (ext === 'csv') setReferenceFormat('csv');
        else setReferenceFormat('json');
        onFileSelect(file);
        // Read preview
        const reader = new FileReader();
        reader.onload = (e) => {
            const text = e.target.result;
            onFileText?.(typeof text === 'string' ? text : '');
        };
        reader.readAsText(file);
    }, [onFileSelect, onFileText, setReferenceFormat]);

    return (
        <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-gray-300 font-medium">
                <Upload className="w-4 h-4 text-purple-400" />
                Reference Data
            </div>

            {/* Format selector */}
            <div className="flex gap-2">
                <button
                    onClick={() => setReferenceFormat('json')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${referenceFormat === 'json'
                        ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40 ring-1 ring-purple-500/20'
                        : 'bg-gray-800/50 text-gray-400 border border-gray-700 hover:border-gray-600 hover:text-gray-300'
                        }`}
                >
                    <FileJson className="w-3.5 h-3.5" />
                    JSON
                </button>
                <button
                    onClick={() => setReferenceFormat('csv')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${referenceFormat === 'csv'
                        ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40 ring-1 ring-purple-500/20'
                        : 'bg-gray-800/50 text-gray-400 border border-gray-700 hover:border-gray-600 hover:text-gray-300'
                        }`}
                >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    CSV
                </button>
                <button
                    disabled
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-800/50 text-gray-600 border border-gray-700 cursor-not-allowed"
                >
                    <Database className="w-3.5 h-3.5" />
                    DB Connection
                    <span className="text-[9px] text-gray-600 ml-0.5">(Soon)</span>
                </button>
            </div>

            {/* Drop zone */}
            <div
                className={`relative border-2 border-dashed rounded-lg p-3 text-center cursor-pointer transition-all
                    ${isDragOver ? 'border-purple-400 bg-purple-500/10' : 'border-gray-700 hover:border-gray-600 bg-gray-800/30'}
                    ${selectedFile ? 'border-solid border-emerald-500/40 bg-emerald-500/5' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setIsDragOver(false); handleFile(e.dataTransfer.files?.[0]); }}
                onClick={() => fileInputRef.current?.click()}
            >
                <input ref={fileInputRef} type="file" className="hidden" accept=".json,.csv"
                    onChange={(e) => handleFile(e.target.files?.[0])} />
                {selectedFile ? (
                    <div className="flex items-center justify-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                        <span className="text-emerald-300 font-medium text-sm">{selectedFile.name}</span>
                        <span className="text-gray-500 text-xs">({(selectedFile.size / 1024).toFixed(1)} KB)</span>
                    </div>
                ) : (
                    <div className="space-y-1">
                        <Upload className="w-6 h-6 text-gray-600 mx-auto" />
                        <p className="text-gray-400 text-xs">Drop your {referenceFormat.toUpperCase()} file here or click to browse</p>
                        <p className="text-gray-600 text-xs">Supports JSON and CSV formats</p>
                    </div>
                )}
            </div>
        </div>
    );
}

function VariableMetadataUploader({ title, subtitle, tone = 'blue', selectedFile, metadataFormat, setMetadataFormat, onFileSelect, onFileText, preview }) {
    const fileInputRef = useRef(null);
    const [isDragOver, setIsDragOver] = useState(false);

    const handleFile = useCallback((file) => {
        if (!file) return;
        const ext = file.name.split('.').pop()?.toLowerCase();
        setMetadataFormat(ext === 'json' ? 'json' : 'csv');
        onFileSelect(file);
        const reader = new FileReader();
        reader.onload = (e) => {
            const text = e.target.result;
            onFileText?.(typeof text === 'string' ? text : '');
        };
        reader.readAsText(file);
    }, [onFileSelect, onFileText, setMetadataFormat]);
    const toneClasses = tone === 'purple'
        ? {
            icon: 'text-purple-300',
            active: 'bg-purple-500/15 text-purple-200 border border-purple-500/35',
            hover: 'hover:border-purple-500/40',
            selected: 'border-purple-500/35 bg-purple-500/5'
        }
        : {
            icon: 'text-blue-300',
            active: 'bg-blue-500/15 text-blue-200 border border-blue-500/35',
            hover: 'hover:border-blue-500/40',
            selected: 'border-blue-500/35 bg-blue-500/5'
        };

    return (
        <div className="rounded-xl border border-gray-700 bg-gray-800/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2 text-sm text-gray-200 font-semibold">
                        <FileSpreadsheet className={`w-4 h-4 ${toneClasses.icon}`} />
                        {title}
                        <span className="text-[10px] text-gray-500 uppercase tracking-wider">Optional</span>
                    </div>
                    <p className="mt-1 text-xs text-gray-500">
                        {subtitle}
                    </p>
                </div>
                <div className="flex gap-2">
                    <button
                        onClick={() => setMetadataFormat('csv')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${metadataFormat === 'csv'
                            ? toneClasses.active
                            : 'bg-gray-900/50 text-gray-400 border border-gray-700 hover:border-gray-600'
                            }`}
                    >
                        <FileSpreadsheet className="w-3.5 h-3.5" /> CSV
                    </button>
                    <button
                        onClick={() => setMetadataFormat('json')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${metadataFormat === 'json'
                            ? toneClasses.active
                            : 'bg-gray-900/50 text-gray-400 border border-gray-700 hover:border-gray-600'
                            }`}
                    >
                        <FileJson className="w-3.5 h-3.5" /> JSON
                    </button>
                </div>
            </div>

            <div
                className={`border border-dashed rounded-lg p-3 cursor-pointer transition-colors ${isDragOver ? 'border-gray-400 bg-gray-700/30' : `border-gray-700 bg-gray-900/40 ${toneClasses.hover}`} ${selectedFile ? toneClasses.selected : ''}`}
                onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setIsDragOver(false); handleFile(e.dataTransfer.files?.[0]); }}
                onClick={() => fileInputRef.current?.click()}
            >
                <input ref={fileInputRef} type="file" className="hidden" accept=".json,.csv"
                    onChange={(e) => handleFile(e.target.files?.[0])} />
                {selectedFile ? (
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                        <span className="inline-flex items-center gap-2 text-emerald-300">
                            <CheckCircle2 className="w-4 h-4" />
                            {selectedFile.name}
                        </span>
                        <span className="text-xs text-gray-500">{preview.rows} rows</span>
                        <span className="text-xs text-gray-500">{preview.variables} variables</span>
                        {preview.layers?.length > 0 && (
                            <span className="text-xs text-gray-500">Layers: {preview.layers.slice(0, 5).join(', ')}</span>
                        )}
                    </div>
                ) : (
                    <div className="flex items-center justify-center gap-2 text-xs text-gray-500 py-1">
                        <Upload className="w-4 h-4" />
                        Drop metadata file or click to browse
                    </div>
                )}
            </div>
            {preview.error && (
                <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-md p-2">{preview.error}</div>
            )}
            <div className="text-[11px] text-gray-600">
                Suggested columns: variable_name, variable_definition, layer_name, table_name.
            </div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// Main Gap Analysis Pane
// ═══════════════════════════════════════════════════════════════
export default function GapAnalysisPane({ loadAnalysisRequest = null, onHistoryChange }) {
    const { projectId, workflows } = useProjectContext();
    const [selectedWorkflow, setSelectedWorkflow] = useState('');
    const [referenceFile, setReferenceFile] = useState(null);
    const [referenceFormat, setReferenceFormat] = useState('json');
    const [source1MetadataFile, setSource1MetadataFile] = useState(null);
    const [source1MetadataFormat, setSource1MetadataFormat] = useState('csv');
    const [source1MetadataText, setSource1MetadataText] = useState('');
    const [source2MetadataFile, setSource2MetadataFile] = useState(null);
    const [source2MetadataFormat, setSource2MetadataFormat] = useState('csv');
    const [source2MetadataText, setSource2MetadataText] = useState('');
    const [useLlm, setUseLlm] = useState(true);
    const [source1SelectedVariables, setSource1SelectedVariables] = useState('');
    const [source2SelectedVariables, setSource2SelectedVariables] = useState('');
    const [isRunning, setIsRunning] = useState(false);
    const [error, setError] = useState(null);
    const [runNotice, setRunNotice] = useState('');
    const [runningStatusSteps, setRunningStatusSteps] = useState([]);
    const [report, setReport] = useState(null);
    const [expandedHops, setExpandedHops] = useState(new Set());
    const [expandedVariables, setExpandedVariables] = useState(new Set());
    const [viewMode, setViewMode] = useState('table'); // 'table' | 'tree'
    const [sourcesCollapsed, setSourcesCollapsed] = useState(false);
    const [summaryCollapsed, setSummaryCollapsed] = useState(true);
    const [workflowGraph, setWorkflowGraph] = useState({ nodes: [], edges: [] });
    const [workflowPreviewLoading, setWorkflowPreviewLoading] = useState(false);
    const [workflowPreviewError, setWorkflowPreviewError] = useState('');
    const [referenceText, setReferenceText] = useState('');
    const pollRef = useRef(null);
    const reportRef = useRef(null);
    const referenceLineagePreview = useMemo(
        () => parseReferencePreview(referenceText, referenceFormat),
        [referenceFormat, referenceText]
    );
    const source1MetadataPreview = useMemo(
        () => parseVariableMetadataPreview(source1MetadataText, source1MetadataFormat),
        [source1MetadataFormat, source1MetadataText]
    );
    const source2MetadataPreview = useMemo(
        () => parseVariableMetadataPreview(source2MetadataText, source2MetadataFormat),
        [source2MetadataFormat, source2MetadataText]
    );
    const workflowTreeHops = useMemo(() => graphEdgePreview(workflowGraph), [workflowGraph]);
    const activeRunNotice = report?.llm_status_message || runNotice;
    const activeRunNoticeWarning = /requested, but|failed|not configured|unavailable/i.test(activeRunNotice || '');

    // Auto-select first workflow
    useEffect(() => {
        if (workflows?.length > 0 && !selectedWorkflow) {
            const firstWf = workflows[0];
            setSelectedWorkflow(typeof firstWf === 'string' ? firstWf : firstWf.name);
        }
    }, [workflows, selectedWorkflow]);

    useEffect(() => {
        let cancelled = false;
        if (!projectId || !selectedWorkflow) {
            setWorkflowGraph({ nodes: [], edges: [] });
            setWorkflowPreviewError('');
            return undefined;
        }

        setWorkflowPreviewLoading(true);
        setWorkflowPreviewError('');
        api.getLineageForWorkflow(projectId, selectedWorkflow)
            .then(data => {
                if (cancelled) return;
                if (data?.error) {
                    setWorkflowGraph({ nodes: [], edges: [] });
                    setWorkflowPreviewError(data.error);
                } else {
                    setWorkflowGraph({
                        nodes: Array.isArray(data?.nodes) ? data.nodes : [],
                        edges: Array.isArray(data?.edges) ? data.edges : []
                    });
                }
            })
            .catch(err => {
                if (cancelled) return;
                setWorkflowGraph({ nodes: [], edges: [] });
                setWorkflowPreviewError(err?.message || 'Could not load workflow preview.');
            })
            .finally(() => {
                if (!cancelled) setWorkflowPreviewLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [projectId, selectedWorkflow]);

    // Poll for results
    const startPolling = useCallback((analysisId) => {
        if (pollRef.current) clearInterval(pollRef.current);
        pollRef.current = setInterval(async () => {
            try {
                const status = await api.getGapAnalysisStatus(projectId, analysisId);
                if (Array.isArray(status?.pipeline_steps)) {
                    setRunningStatusSteps(status.pipeline_steps);
                }
                if (status?.llm_status_message) {
                    setRunNotice(status.llm_status_message);
                }
                if (status?.status === 'completed' || status?.status === 'failed') {
                    clearInterval(pollRef.current);
                    pollRef.current = null;
                    if (status.status === 'completed') {
                        const reportData = await api.getGapAnalysisReport(projectId, analysisId);
                        setReport(reportData);
                        setRunNotice(reportData?.llm_status_message || status.llm_status_message || '');
                        onHistoryChange?.();
                    } else {
                        setError(status.error_message || 'Analysis failed.');
                    }
                    setRunningStatusSteps([]);
                    setIsRunning(false);
                }
            } catch (err) {
                console.error('Polling error:', err);
            }
        }, 2000);
    }, [projectId, onHistoryChange]);

    useEffect(() => {
        return () => { if (pollRef.current) clearInterval(pollRef.current); };
    }, []);

    useEffect(() => {
        if (report?.status === 'completed') {
            setSourcesCollapsed(true);
            requestAnimationFrame(() => {
                reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }
    }, [report]);

    const handleRun = async () => {
        if (!selectedWorkflow || !referenceFile) return;
        setError(null);
        setRunNotice('');
        setRunningStatusSteps([]);
        setReport(null);
        setIsRunning(true);
        setSourcesCollapsed(false);
        setExpandedHops(new Set());
        setExpandedVariables(new Set());

        try {
            const res = await api.startGapAnalysis(
                projectId,
                selectedWorkflow,
                referenceFile,
                referenceFormat,
                useLlm,
                source1MetadataFile,
                source1MetadataFormat,
                source2MetadataFile,
                source2MetadataFormat,
                source1SelectedVariables,
                source2SelectedVariables
            );
            if (res?.error) {
                setError(res.error);
                setIsRunning(false);
                return;
            }
            if (res?.llm_status_message) {
                setRunNotice(res.llm_status_message);
            }
            if (res?.analysis_id) {
                startPolling(res.analysis_id);
            }
        } catch (err) {
            setError(err.message);
            setIsRunning(false);
        }
    };

    const handleLoadReport = useCallback(async (analysisId) => {
        if (!projectId || !analysisId) return;
        setError(null);
        setRunNotice('');
        setRunningStatusSteps([]);
        setIsRunning(true);
        try {
            const reportData = await api.getGapAnalysisReport(projectId, analysisId);
            if (reportData?.error) {
                setError(reportData.error);
            } else {
                setReport(reportData);
                setRunNotice(reportData?.llm_status_message || '');
                setSourcesCollapsed(reportData?.status === 'completed');
            }
        } catch (err) {
            setError(err.message);
        }
        setIsRunning(false);
    }, [projectId]);

    useEffect(() => {
        if (loadAnalysisRequest === null) {
            setReport(null);
            setError(null);
            setRunNotice('');
            setRunningStatusSteps([]);
            setSourcesCollapsed(false);
        } else if (loadAnalysisRequest?.analysisId) {
            handleLoadReport(loadAnalysisRequest.analysisId);
        }
    }, [loadAnalysisRequest, handleLoadReport]);

    const toggleHop = (idx) => {
        setExpandedHops(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
        });
    };

    const toggleVariable = (idx) => {
        setExpandedVariables(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
        });
    };

    const handleDownloadCSV = () => {
        const variableRows = report?.variable_lineage_comparisons || [];
        const lines = variableRows.length > 0
            ? ['Variable,Workflow Variable,Reference Variable,Variable Definition,Workflow Present,Reference Present,Logic Match %,Structure Match %,Workflow Layers,Reference Layers,Upliftment Needed,Upliftment Note,Observation']
            : ['Hop,Source Table (A),Target Table (A),Source Table (B),Target Table (B),Variable Match %,Logic Match %,Status,Hop Review Notes'];
        if (variableRows.length > 0) {
            variableRows.forEach(c => {
                lines.push([
                    csvEscape(c.variable_name),
                    csvEscape(c.workflow_variable_name || ''),
                    csvEscape(c.reference_variable_name || ''),
                    csvEscape(c.variable_definition || ''),
                    c.workflow_present ? 'true' : 'false',
                    c.reference_present ? 'true' : 'false',
                    c.logic_match_pct || 0,
                    c.structure_match_pct || 0,
                    csvEscape((c.workflow_layer_names || []).join(' > ')),
                    csvEscape((c.reference_layer_names || []).join(' > ')),
                    c.upliftment_needed ? 'true' : 'false',
                    csvEscape(c.upliftment_note || ''),
                    csvEscape(c.layer_observation || c.structure_note || '')
                ].join(','));
            });
        } else {
            report?.hop_comparisons?.forEach((c, i) => {
                lines.push(`${i + 1},${csvEscape(c.source_table_a)},${csvEscape(c.target_table_a)},${csvEscape(c.source_table_b)},${csvEscape(c.target_table_b)},${c.variable_match_pct},${c.logic_match_pct},${csvEscape(c.alignment_status)},${csvEscape((c.upliftment_items || []).join('; '))}`);
            });
        }
        const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `gap_analysis_${report.workflow_name || 'report'}.csv`;
        a.click(); URL.revokeObjectURL(url);
    };

    return (
        <div className="h-full overflow-y-auto bg-gray-900">
            <div className="p-4 space-y-4 pb-8">
                <div className="flex items-center gap-3">
                    <GitCompareArrows className="w-5 h-5 text-indigo-400" />
                    <h2 className="text-lg font-semibold text-gray-100">Gap Analysis</h2>
                    <span className="text-xs text-gray-500 bg-gray-800 px-2 py-0.5 rounded-full">Compare Lineage</span>
                </div>

                {report?.status === 'completed' && sourcesCollapsed ? (
                    <SourceSetupSummary
                        selectedWorkflow={selectedWorkflow}
                        referenceFile={referenceFile}
                        source1MetadataFile={source1MetadataFile}
                        source2MetadataFile={source2MetadataFile}
                        onEdit={() => setSourcesCollapsed(false)}
                    />
                ) : (
                    <>
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
                        <SourcePanel title="CADWm" icon={Layers} tone="blue">
                        <div className="rounded-lg border border-gray-700 bg-gray-900/40 p-3 min-h-[146px]">
                            <div className="flex items-center gap-2 text-sm text-gray-300 font-medium mb-3">
                                <Layers className="w-4 h-4 text-blue-400" />
                                Workflow
                            </div>
                            <label className="text-[10px] text-gray-500 uppercase tracking-wider">Select workflow</label>
                            <select
                                value={selectedWorkflow}
                                onChange={(e) => setSelectedWorkflow(e.target.value)}
                                className="mt-1.5 w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30"
                            >
                                <option value="">Select workflow...</option>
                                {(workflows || []).map(w => {
                                    const wfName = typeof w === 'string' ? w : w.name;
                                    return <option key={wfName} value={wfName}>{wfName}</option>;
                                })}
                            </select>
                            
                            <div className="mt-3 border-t border-gray-700/50 pt-3">
                                <label className="text-[10px] text-gray-500 uppercase tracking-wider">Target Variables (comma-separated)</label>
                                <input
                                    type="text"
                                    value={source1SelectedVariables}
                                    onChange={(e) => setSource1SelectedVariables(e.target.value)}
                                    placeholder="e.g. TOTAL_EXPECTED_LOSS, RISK_WEIGHT"
                                    className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30"
                                />
                                <p className="text-[10px] text-gray-500 mt-1">Leave blank to analyze all target variables</p>
                            </div>
                        </div>
                        <PreviewBox
                            title="Tree Preview"
                            icon={TreePine}
                            emptyText="Workflow tree preview will appear here."
                            className="min-h-[254px] flex-1"
                            bodyClassName="min-h-48"
                            isLoading={workflowPreviewLoading}
                            error={!workflowPreviewError && selectedWorkflow && workflowGraph.edges.length === 0 ? 'No lineage hops found for this workflow.' : ''}
                        >
                            {workflowGraph.edges.length > 0 ? (
                                <GraphicalTreePreview hops={workflowTreeHops} tone="blue" />
                            ) : null}
                        </PreviewBox>
                        </SourcePanel>

                        <SourcePanel title="CIB Data Refinery" icon={Upload} tone="purple">
                        <div className="rounded-lg border border-gray-700 bg-gray-900/40 p-3 min-h-[146px]">
                            <ReferenceUploader
                                onFileSelect={setReferenceFile}
                                selectedFile={referenceFile}
                                referenceFormat={referenceFormat}
                                setReferenceFormat={setReferenceFormat}
                                onFileText={setReferenceText}
                            />
                            
                            <div className="mt-3 border-t border-gray-700/50 pt-3">
                                <label className="text-[10px] text-gray-500 uppercase tracking-wider">Target Variables (comma-separated)</label>
                                <input
                                    type="text"
                                    value={source2SelectedVariables}
                                    onChange={(e) => setSource2SelectedVariables(e.target.value)}
                                    placeholder="e.g. TOTAL_EXPECTED_LOSS, RISK_WEIGHT"
                                    className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500/30"
                                />
                                <p className="text-[10px] text-gray-500 mt-1">Leave blank to analyze all target variables</p>
                            </div>
                        </div>
                        <PreviewBox
                            title="Tree Preview"
                            icon={TreePine}
                            emptyText="Parsed reference tree preview will appear here."
                            className="min-h-[254px] flex-1"
                            bodyClassName="min-h-48"
                            error={referenceText ? referenceLineagePreview.error : ''}
                        >
                            {referenceText && referenceLineagePreview.hops.length > 0 ? (
                                <GraphicalTreePreview hops={referenceLineagePreview.hops} tone="purple" />
                            ) : null}
                        </PreviewBox>
                        </SourcePanel>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        <VariableMetadataUploader
                            title="CADWm variable definitions & layers"
                            subtitle="Upload CADWm variable names, definitions, and layers such as CDA/MDA/GDA."
                            tone="blue"
                            selectedFile={source1MetadataFile}
                            metadataFormat={source1MetadataFormat}
                            setMetadataFormat={setSource1MetadataFormat}
                            onFileSelect={setSource1MetadataFile}
                            onFileText={setSource1MetadataText}
                            preview={source1MetadataPreview}
                        />
                        <VariableMetadataUploader
                            title="CIB Data Refinery variable definitions & layers"
                            subtitle="Upload CIB Data Refinery variable names, definitions, and layers such as Silver/Gold."
                            tone="purple"
                            selectedFile={source2MetadataFile}
                            metadataFormat={source2MetadataFormat}
                            setMetadataFormat={setSource2MetadataFormat}
                            onFileSelect={setSource2MetadataFile}
                            onFileText={setSource2MetadataText}
                            preview={source2MetadataPreview}
                        />
                    </div>

                    {/* Action bar */}
                    <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-xs text-gray-400 cursor-pointer">
                            <input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)}
                                className="rounded border-gray-600 bg-gray-800 text-indigo-500 focus:ring-indigo-500/30 w-3.5 h-3.5" />
                            Use AI agents for Gap analysis
                        </label>
                    </div>
                    <button
                        onClick={handleRun}
                        disabled={isRunning || !selectedWorkflow || !referenceFile}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all
                            bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500
                            text-white shadow-lg shadow-indigo-500/20
                            disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
                    >
                        {isRunning ? (
                            <><Loader2 className="w-4 h-4 animate-spin" /> Analyzing...</>
                        ) : (
                            <><GitCompareArrows className="w-4 h-4" /> Run Gap Analysis</>
                        )}
                    </button>
                    </div>
                    </>
                )}
                {/* ─── Error ─── */}
                {error && (
                    <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-center gap-2">
                        <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
                        <span className="text-sm text-red-300">{error}</span>
                    </div>
                )}

                {activeRunNotice && (
                    <div className={`p-3 rounded-lg border flex items-center gap-2 ${
                        activeRunNoticeWarning
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                            : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-200'
                    }`}>
                        {activeRunNoticeWarning ? (
                            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                        ) : (
                            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                        )}
                        <span className="text-sm">{activeRunNotice}</span>
                    </div>
                )}

                {/* ─── Report Body ─── */}
                <div ref={reportRef} className="space-y-4 scroll-mt-4">
                {isRunning && !report && (
                    <div className="flex flex-col items-center justify-center py-20 space-y-4">
                        <div className="relative">
                            <div className="w-16 h-16 rounded-full border-4 border-indigo-500/30 animate-pulse" />
                            <Loader2 className="w-8 h-8 text-indigo-400 animate-spin absolute top-4 left-4" />
                        </div>
                        <span className="text-gray-400 text-sm">Running gap analysis...</span>
                        <span className="text-gray-600 text-xs">Matching variables and comparing full lineage logic</span>
                        {runningStatusSteps.length > 0 && (
                            <div className="w-full max-w-5xl px-4">
                                <PipelineStatus steps={runningStatusSteps} />
                            </div>
                        )}
                    </div>
                )}

                {!report && !isRunning && (
                    <div className="flex flex-col items-center justify-center py-20 space-y-3 text-gray-600">
                        <GitCompareArrows className="w-12 h-12" />
                        <p className="text-sm">Select a workflow and upload reference data to start</p>
                    </div>
                )}

                {report && report.status === 'completed' && (
                    <>
                        <PipelineStatus steps={report.pipeline_steps || []} />

                        {/* ─── Aggregate Summary ─── */}
                        <div className="bg-gradient-to-br from-gray-800/80 to-gray-800/50 rounded-2xl border border-gray-700 p-6">
                            <div className="flex items-center justify-between">
                                <h3
                                    className="text-sm font-semibold text-gray-200 flex items-center gap-2 cursor-pointer select-none hover:text-gray-100 transition-colors"
                                    onClick={() => setSummaryCollapsed(prev => !prev)}
                                >
                                    {summaryCollapsed ? <ChevronRight className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                                    <BarChart3 className="w-4 h-4 text-indigo-400" /> Summary — {report.workflow_name}
                                </h3>
                                <div className="flex items-center gap-2">
                                    <button onClick={() => setViewMode('table')}
                                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${viewMode === 'table' ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'text-gray-500 hover:text-gray-400'}`}>
                                        <Layers className="w-3.5 h-3.5 inline mr-1" />Table
                                    </button>
                                    <button onClick={() => setViewMode('tree')}
                                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${viewMode === 'tree' ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'text-gray-500 hover:text-gray-400'}`}>
                                        <TreePine className="w-3.5 h-3.5 inline mr-1" />Tree
                                    </button>
                                    <button onClick={handleDownloadCSV}
                                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-gray-400 hover:text-gray-200 bg-gray-800 border border-gray-700 hover:border-gray-600 transition-colors">
                                        <Download className="w-3.5 h-3.5" /> CSV
                                    </button>
                                </div>
                            </div>

                            {!summaryCollapsed && (
                                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mt-4">
                                    <ScoreTile label="Variable Match" value={report.overall_variable_match_pct || 0} icon={Layers} tone="purple" />
                                    <ScoreTile label="Logic Match" value={report.overall_logic_match_pct || 0} icon={BarChart3} tone="emerald" />
                                    <ScoreTile label="Coverage" value={report.overall_coverage_pct || 0} icon={CheckCircle2} tone="blue" />
                                    <ScoreTile label="Structure Match" value={report.overall_hop_match_pct || 0} icon={TreePine} tone="blue" />
                                    <ScoreTile label="Confidence" value={report.overall_confidence_pct || 0} icon={CheckCircle2} tone="emerald" />
                                    <ScoreTile label="Findings" value={report.total_findings || 0} icon={AlertTriangle} suffix="" tone={report.total_findings > 0 ? "orange" : "emerald"} />
                                </div>
                            )}
                        </div>

                        {/* ─── Tree View ─── */}
                        {viewMode === 'tree' && (
                            <div className="grid grid-cols-2 gap-4">
                                <div className="bg-gray-800/50 rounded-xl border border-gray-700 p-4">
                                    <h4 className="text-xs text-blue-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                                        <TreePine className="w-3.5 h-3.5" /> Workflow Lineage
                                    </h4>
                                    <div className="space-y-3">
                                        {variableTreeGroups(report, 'workflow').map((path, pathIdx) => (
                                            <div key={pathIdx} className="space-y-1">
                                                <div className="text-[10px] text-gray-500 uppercase tracking-wider pt-1">
                                                    {path.label}
                                                </div>
                                                {path.steps.map((hop, i) => (
                                                    <LineageTreeNode key={`${pathIdx}-${i}`} hop={hop} side="workflow" depth={i} />
                                                ))}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                                <div className="bg-gray-800/50 rounded-xl border border-gray-700 p-4">
                                    <h4 className="text-xs text-purple-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                                        <TreePine className="w-3.5 h-3.5" /> Reference Lineage
                                    </h4>
                                    <div className="space-y-3">
                                        {variableTreeGroups(report, 'reference').map((path, pathIdx) => (
                                            <div key={pathIdx} className="space-y-1">
                                                <div className="text-[10px] text-gray-500 uppercase tracking-wider pt-1">
                                                    {path.label}
                                                </div>
                                                {path.steps.map((hop, i) => (
                                                    <LineageTreeNode key={`${pathIdx}-${i}`} hop={hop} side="reference" depth={i} />
                                                ))}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* ─── Hop Comparison Table ─── */}
                        {viewMode === 'table' && (
                            <>
                            <VariableLineageTable
                                comparisons={report.variable_lineage_comparisons || []}
                                expandedVariables={expandedVariables}
                                toggleVariable={toggleVariable}
                            />

                            <div className="bg-gray-800/30 rounded-xl border border-gray-700 overflow-hidden">
                                <div className="px-4 py-3 border-b border-gray-700 bg-gray-800/40">
                                    <h3 className="text-sm font-semibold text-gray-200 flex items-center gap-2">
                                        <TreePine className="w-4 h-4 text-gray-400" /> Hop Structure Audit
                                    </h3>
                                    <p className="text-xs text-gray-400 mt-1 ml-6">
                                        Compares table-to-table structural alignment. 
                                        {report?.selected_source1_variables?.length > 0 || report?.selected_source2_variables?.length > 0
                                            ? " Scoped to hops relevant to your selected target variables." 
                                            : " Showing full workflow lineage alignment."}
                                    </p>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm">
                                        <thead>
                                            <tr className="bg-gray-800/60 text-gray-400 border-b border-gray-700">
                                                <th className="text-left py-3 px-4 font-medium w-10">#</th>
                                                <th className="text-left py-3 px-4 font-medium">Source → Target</th>
                                                <th className="text-center py-3 px-4 font-medium">Variable Match</th>
                                                <th className="text-center py-3 px-4 font-medium">Logic Match</th>
                                                <th className="text-center py-3 px-4 font-medium">Status</th>
                                                <th className="text-center py-3 px-4 font-medium">Notes</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {(report.hop_comparisons || []).map((comp, idx) => (
                                                <React.Fragment key={idx}>
                                                    <tr className="border-b border-gray-800 hover:bg-gray-800/30 cursor-pointer transition-colors"
                                                        onClick={() => toggleHop(idx)}>
                                                        <td className="py-3 px-4 text-gray-500">
                                                            <div className="flex items-center gap-1.5">
                                                                {expandedHops.has(idx) ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                                                {idx + 1}
                                                            </div>
                                                        </td>
                                                        <td className="py-3 px-4">
                                                            <div className="flex items-center gap-1.5 text-gray-200">
                                                                <span className="truncate max-w-[140px]" title={comp.source_table_a || comp.source_table_b}>{comp.source_table_a || comp.source_table_b || '—'}</span>
                                                                <ArrowRight className="w-3 h-3 text-gray-500 flex-shrink-0" />
                                                                <span className="truncate max-w-[140px] font-medium" title={comp.target_table_a || comp.target_table_b}>{comp.target_table_a || comp.target_table_b || '—'}</span>
                                                            </div>
                                                        </td>
                                                        <td className="py-3 px-4 text-center">
                                                            {comp.alignment_status === 'matched' ? (
                                                                <div className="flex items-center justify-center gap-2">
                                                                    <div className="w-16 h-1.5 rounded-full bg-gray-700 overflow-hidden">
                                                                        <div className={`h-full rounded-full ${matchBarColor(comp.variable_match_pct)}`}
                                                                            style={{ width: `${comp.variable_match_pct}%`, transition: 'width 0.5s' }} />
                                                                    </div>
                                                                    <span className={`text-xs font-bold ${matchColor(comp.variable_match_pct)}`}>
                                                                        {(comp.variable_match_pct || 0) >= 90 ? 'Aligned' : (comp.variable_match_pct || 0) >= 50 ? 'Partial' : (comp.variable_match_pct || 0) > 0 ? 'Low' : 'Gap'}
                                                                    </span>
                                                                </div>
                                                            ) : <span className="text-gray-600">—</span>}
                                                        </td>
                                                        <td className="py-3 px-4 text-center">
                                                            {comp.alignment_status === 'matched' ? (
                                                                <div className="flex items-center justify-center gap-2">
                                                                    <div className="w-16 h-1.5 rounded-full bg-gray-700 overflow-hidden">
                                                                        <div className={`h-full rounded-full ${matchBarColor(comp.logic_match_pct)}`}
                                                                            style={{ width: `${comp.logic_match_pct}%`, transition: 'width 0.5s' }} />
                                                                    </div>
                                                                    <span className={`text-xs font-bold ${matchColor(comp.logic_match_pct)}`}>
                                                                        {(comp.logic_match_pct || 0) >= 90 ? 'Aligned' : (comp.logic_match_pct || 0) >= 50 ? 'Partial' : (comp.logic_match_pct || 0) > 0 ? 'Low' : 'Gap'}
                                                                    </span>
                                                                </div>
                                                            ) : <span className="text-gray-600">—</span>}
                                                        </td>
                                                        <td className="py-3 px-4 text-center">
                                                            {comp.alignment_status === 'matched' ? (
                                                                <CheckCircle2 className="w-4 h-4 text-emerald-400 mx-auto" />
                                                            ) : comp.alignment_status === 'unmatched_a_only' ? (
                                                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/20">Workflow only</span>
                                                            ) : (
                                                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/20">Reference only</span>
                                                            )}
                                                        </td>
                                                        <td className="py-3 px-4 text-center">
                                                            {comp.upliftment_items?.length > 0 ? (
                                                                <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${matchBg(100 - (comp.upliftment_items.length * 20))}`}>
                                                                    <AlertTriangle className="w-3 h-3" />
                                                                    {comp.upliftment_items.length}
                                                                </span>
                                                            ) : (
                                                                <CheckCircle2 className="w-4 h-4 text-emerald-400/50 mx-auto" />
                                                            )}
                                                        </td>
                                                    </tr>
                                                    {expandedHops.has(idx) && (
                                                        <tr>
                                                            <td colSpan={6} className="px-4 pb-3">
                                                                <HopDetailPanel comparison={comp} />
                                                            </td>
                                                        </tr>
                                                    )}
                                                </React.Fragment>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            </>
                        )}
                    </>
                )}

                {report && report.status === 'failed' && (
                    <div className="flex flex-col items-center justify-center py-20 space-y-3">
                        <XCircle className="w-12 h-12 text-red-400" />
                        <p className="text-red-300 text-sm">{report.error_message || 'Analysis failed.'}</p>
                    </div>
                )}
            </div>
        </div>
        </div>
    );
}
