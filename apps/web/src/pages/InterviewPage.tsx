import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Check, CheckCircle2, Circle, Lightbulb, Play, Save } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ErrorBanner, Field, ProgressBar, Spinner, StatusBadge, TextArea } from '../components/ui';
import { fmtDate } from '../lib/format';

export function InterviewPage() {
  const { interviewId } = useParams<{ interviewId: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const { data, loading, error, reload, setData } = useLoad<any>(() => api(`/api/community/interviews/${interviewId}`), [interviewId]);
  const interview = data?.interview;
  const questions: any[] = interview?.questions ?? [];
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState('');
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [doc, setDoc] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!interview) return;
    if (!selectedId || !questions.some(q => q.id === selectedId)) {
      const first = data?.nextQuestion?.id ?? questions[0]?.id ?? '';
      setSelectedId(first);
      setDraft(interview.answers?.[first] ?? '');
      setDirty(false);
    }
    setDoc(interview.productDoc ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interview?.id, data?.nextQuestion?.id]);

  const selected = useMemo(() => questions.find(q => q.id === selectedId), [questions, selectedId]);
  const answeredCount = interview?.answeredCount ?? 0;
  const total = interview?.totalQuestions ?? 12;
  const completion = interview?.completion ?? 0;
  const isComplete = interview?.status === 'completed';

  const selectQuestion = (id: string) => {
    if (dirty && draft !== (interview?.answers?.[selectedId] ?? '') && !window.confirm('Discard unsaved changes to this answer?')) return;
    setSelectedId(id); setDraft(interview?.answers?.[id] ?? ''); setFollowUp(null); setDirty(false);
  };

  const applyResponse = (res: any) => {
    setData((prev: any) => prev ? { ...prev, interview: res.interview, nextQuestion: res.nextQuestion ?? prev.nextQuestion } : prev);
  };

  const save = async (goNext = false) => {
    if (!selectedId) return;
    setSaving(true);
    try {
      const res = await api(`/api/community/interviews/${interviewId}/answer`, { body: { questionId: selectedId, answer: draft } });
      applyResponse(res);
      setDirty(false);
      setFollowUp(res.followUp ?? null);
      toast('ok', draft.trim() ? 'Answer saved.' : 'Answer cleared.');
      if (goNext) {
        const next = res.nextQuestion;
        if (next && next.id !== selectedId) { setSelectedId(next.id); setDraft(res.interview.answers?.[next.id] ?? ''); setFollowUp(null); }
        else { const idx = questions.findIndex(q => q.id === selectedId); const cand = questions.slice(idx + 1).find(q => q.id !== selectedId) ?? questions.find(q => q.id !== selectedId); if (cand) { setSelectedId(cand.id); setDraft(res.interview.answers?.[cand.id] ?? ''); } }
      }
    } catch (e: any) { toast('error', e?.message ?? 'Could not save answer'); }
    finally { setSaving(false); }
  };

  const jumpToNextUnanswered = () => {
    const next = questions.find(q => q.id !== selectedId && !interview?.answers?.[q.id]);
    if (next) selectQuestion(next.id);
  };

  const complete = async () => {
    setCompleting(true);
    try {
      const res = await api(`/api/community/interviews/${interviewId}/complete`, { method: 'POST' });
      applyResponse(res);
      toast('ok', 'Interview completed. Product-launch simulations are now unlocked.');
    } catch (e: any) { toast('error', e?.message ?? 'Could not complete interview'); }
    finally { setCompleting(false); }
  };

  const saveDoc = async () => {
    setSavingDoc(true);
    try { const res = await api(`/api/community/interviews/${interviewId}`, { method: 'PATCH', body: { productDoc: doc } }); applyResponse(res); toast('ok', 'Product notes saved.'); }
    catch (e: any) { toast('error', e?.message ?? 'Could not save notes'); }
    finally { setSavingDoc(false); }
  };

  if (loading && !interview) return <div className="panel-pad"><Spinner label="Loading interview…" /></div>;
  if (error && !interview) return <ErrorBanner error={error} onRetry={reload} />;
  if (!interview) return null;

  return (
    <>
      <PageHeader back={{ to: '/community?tab=interviews', label: 'Interviews & Research' }} eyebrow={<><span className="mono">{interview.id}</span></>}
        title={interview.title} sub="A discovery interview grounds every simulation. Be specific: the simulated population and the research stage use these answers verbatim."
        actions={<>
          {isComplete ? <Badge tone="ok"><CheckCircle2 size={12} /> Completed</Badge> : <StatusBadge status="in_progress" label="In progress" />}
          <Button variant="secondary" onClick={() => navigate('/community?new=1')} disabled={!isComplete}><Play size={14} /> Run simulation</Button>
        </>} />

      <Card>
        <div className="interview-top">
          <div className="interview-top-main">
            <div className="row-between"><span className="small muted">{answeredCount} of {total} questions answered</span><span className="strong">{completion}%</span></div>
            <ProgressBar value={completion} tone={isComplete ? 'ok' : 'accent'} />
            {interview.missing?.length ? <div className="small muted" style={{ marginTop: 6 }}>{interview.missing.length} unanswered · {interview.missingRequired?.length ? `${interview.missingRequired.length} required remaining` : 'all required questions answered'}</div> : <div className="small ok-text" style={{ marginTop: 6 }}><CheckCircle2 size={13} /> All 12 questions answered.</div>}
          </div>
          <div className="interview-top-actions">
            {!isComplete ? <Button variant="primary" onClick={complete} loading={completing} disabled={answeredCount < total}><CheckCircle2 size={15} /> Mark complete</Button> : <Button variant="secondary" onClick={() => navigate('/community?new=1')}><Play size={14} /> Run simulation</Button>}
          </div>
        </div>
      </Card>

      <div className="interview-layout">
        <aside className="q-nav">
          <div className="mini-label" style={{ marginBottom: 8 }}>Questions</div>
          {questions.map((q, i) => {
            const done = Boolean(interview.answers?.[q.id]);
            return (
              <button key={q.id} className={`q-nav-item ${selectedId === q.id ? 'active' : ''}`} onClick={() => selectQuestion(q.id)}>
                <span className={`q-num ${done ? 'done' : ''}`}>{done ? <Check size={12} /> : i + 1}</span>
                <span className="q-nav-text">{q.prompt}{q.required ? '' : ''}</span>
              </button>
            );
          })}
        </aside>

        <div className="stack">
          {isComplete ? <div className="banner banner-ok"><CheckCircle2 size={16} /><div className="banner-text">This interview is completed. You can still refine answers. Changes saved here apply to future simulations.</div></div> : null}
          {selected ? (
            <Card>
              <div className="question-head">
                <span className="q-big-num">{questions.findIndex(q => q.id === selected.id) + 1}<span className="q-of"> / {total}</span></span>
                {selected.required ? <Badge tone="warn">Required</Badge> : <Badge tone="muted">Optional</Badge>}
                {interview.answers?.[selected.id] ? <Badge tone="ok"><Check size={11} /> Answered</Badge> : null}
              </div>
              <h2 className="question-title">{selected.prompt}</h2>
              {selected.hint ? <p className="question-hint"><Lightbulb size={14} /> {selected.hint}</p> : null}
              <Field label="Your answer">
                <TextArea rows={7} value={draft} onChange={e => { setDraft(e.target.value); setDirty(true); }} placeholder="Write as much or as little as you know. Specific numbers and names make simulations more realistic." autoFocus />
              </Field>
              {followUp ? (
                <div className="followup">
                  <div className="followup-label"><Lightbulb size={14} /> Follow-up prompt</div>
                  <div>{followUp}</div>
                  <div className="small muted" style={{ marginTop: 6 }}>You can refine your answer above with this in mind, or press “Save & next”.</div>
                </div>
              ) : null}
              <div className="question-actions">
                <Button variant="primary" onClick={() => save(false)} loading={saving}><Save size={14} /> Save answer</Button>
                <Button variant="secondary" onClick={() => save(true)} loading={saving} disabled={!draft.trim()}>Save & next <ArrowRight size={14} /></Button>
                {answeredCount < total ? <Button variant="ghost" onClick={jumpToNextUnanswered}>Jump to next unanswered</Button> : null}
                {dirty ? <span className="small warn-text">Unsaved changes</span> : null}
              </div>
            </Card>
          ) : null}

          <Card title="Product documentation / notes" subtitle="Optional context (pricing tables, feature lists, launch plans) stored with the interview and available to research and simulation planning.">
            <TextArea rows={5} value={doc} onChange={e => setDoc(e.target.value)} placeholder="Paste docs, pricing, FAQs or launch notes…" />
            <div className="row-actions" style={{ marginTop: 10 }}><Button size="sm" variant="secondary" onClick={saveDoc} loading={savingDoc}>Save notes</Button><span className="small muted">Updated {fmtDate(interview.updatedAt)}</span></div>
          </Card>
        </div>
      </div>
    </>
  );
}
