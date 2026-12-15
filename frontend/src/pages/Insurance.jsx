import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  errorMessage,
  getComplianceOverview,
  getInsuranceCase,
  getInsurancePolicies,
  getSites,
  runComplianceAssessment,
} from '../services/api.js';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import { RiskBadge } from '../components/Badges.jsx';
import Icon from '../components/Icon.jsx';

function money(value, currency = '') {
  if (value == null || value === '') return 'Not recorded';
  return `${currency ? `${currency} ` : ''}${Number(value).toLocaleString()}`;
}

export default function Insurance() {
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [insurance, setInsurance] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSites()
      .then((data) => {
        setSites(data);
        if (data.length) setSiteId((current) => current || data[0]._id);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const load = useCallback(async () => {
    if (!siteId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [insuranceData, policyData, overviewData] = await Promise.all([
        getInsuranceCase(siteId),
        getInsurancePolicies(siteId),
        getComplianceOverview(siteId),
      ]);
      setInsurance(insuranceData);
      setPolicies(Array.isArray(policyData) ? policyData : []);
      setOverview(overviewData);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const assess = async () => {
    setBusy(true);
    setError('');
    try {
      await runComplianceAssessment(siteId, 'Insurance dashboard');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !insurance && !overview) return <LoadingBlock label="Loading insurance exposure…" />;

  const coverage = insurance?.coverage || {};
  const confirmedPolicies = policies.filter(
    (policy) => (policy.verificationStatus || 'Confirmed') === 'Confirmed',
  );

  return (
    <div>
      <PageHeader
        eyebrow="Module 3 · Insurance analytics"
        title="Insurance dashboard"
        description="Explainable 0–100 exposure from hazards, worker safety, compliance and recorded incidents. The platform never estimates premiums, claim amounts or financial losses."
        actions={
          <div className="page-actions">
            <select
              className="select"
              value={siteId}
              onChange={(event) => setSiteId(event.target.value)}
              aria-label="Choose a site"
            >
              <option value="">Choose a site…</option>
              {sites.map((site) => (
                <option key={site._id} value={site._id}>
                  {site.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-primary" onClick={assess} disabled={!siteId || busy}>
              <Icon name="activity" size={16} /> Run assessment
            </button>
          </div>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={load} /> : null}

      {!siteId ? (
        <p className="muted">Choose a site to view its insurance exposure.</p>
      ) : !insurance ? (
        <section className="panel">
          <p className="muted">
            No insurance assessment exists for this site yet. Run the assessment or the project
            workflow to generate one.
          </p>
        </section>
      ) : (
        <>
          <section className={`hero-strip tone-${insurance.riskLevel === 'Critical' || insurance.riskLevel === 'High' ? 'critical' : insurance.riskLevel === 'Medium' ? 'warning' : 'ok'}`}>
            <div className="hero-main">
              <span className="hero-label">Insurance exposure</span>
              <div className="hero-score-row">
                <span className="hero-score">{insurance.riskScore}</span>
                <span className="hero-score-unit">/ 100</span>
                <span className={`hero-state tone-${insurance.riskLevel === 'Critical' ? 'critical' : insurance.riskLevel === 'High' ? 'critical' : insurance.riskLevel === 'Medium' ? 'warning' : 'ok'}`}>
                  {insurance.riskLevel}
                </span>
              </div>
              <div className="hero-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(3, insurance.riskScore)}%` }} />
              </div>
              <p className="hero-note">{insurance.exposureSummary}</p>
            </div>
            <div className="hero-side">
              <div className="hero-side-item">
                <span>Claim risk</span>
                <strong>
                  <RiskBadge level={insurance.claimRisk} />
                </strong>
              </div>
              <div className="hero-side-item">
                <span>Highest severity</span>
                <strong>{insurance.severity}</strong>
              </div>
              <div className="hero-side-item">
                <span>Incidents</span>
                <strong>
                  {insurance.incidentSummary?.count ?? 0}
                  {insurance.incidentSummary?.openCount
                    ? ` · ${insurance.incidentSummary.openCount} open`
                    : ''}
                </strong>
              </div>
              <div className="hero-side-item">
                <span>Policy status</span>
                <strong>{coverage.status || 'Not on file'}</strong>
              </div>
            </div>
          </section>

          <section className="panel-grid two">
            <div className="panel">
              <div className="panel-heading">
                <h3 className="panel-title">Exposure factors</h3>
                <span className="panel-count">{insurance.factors?.length ?? 0}</span>
              </div>
              <div className="factor-list">
                {(insurance.factors || []).map((factor) => (
                  <div className="factor-row" key={factor.key}>
                    <div className="factor-head">
                      <span>
                        {factor.label} <em>{factor.weight}%</em>
                      </span>
                      <strong>{factor.score}</strong>
                    </div>
                    <div className="factor-bar">
                      <span
                        style={{
                          width: `${Math.min(100, Math.max(0, factor.score))}%`,
                          background:
                            factor.score >= 70 ? '#dc2626' : factor.score >= 40 ? '#d97706' : '#16a34a',
                        }}
                      />
                    </div>
                    <p className="factor-detail">{factor.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel">
              <div className="panel-heading">
                <h3 className="panel-title">Coverage</h3>
                <Link to="/compliance" className="text-link">
                  Policy records <Icon name="arrowRight" size={13} />
                </Link>
              </div>
              <div className="summary-stats">
                <div>
                  <strong>{coverage.status || 'Not on file'}</strong>
                  <span>status</span>
                </div>
                <div>
                  <strong>{money(coverage.coverageLimit, coverage.currency)}</strong>
                  <span>coverage limit</span>
                </div>
                <div>
                  <strong>{confirmedPolicies.length}</strong>
                  <span>confirmed policies</span>
                </div>
              </div>
              {coverage.gaps?.length ? (
                <>
                  <h4 className="mini-heading">Coverage gaps</h4>
                  <ul className="recommendation-list">
                    {coverage.gaps.map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="muted">No coverage gap was identified from the recorded policies.</p>
              )}
              <h4 className="mini-heading">Recommended actions</h4>
              {insurance.recommendations?.length ? (
                <ul className="recommendation-list">
                  {insurance.recommendations.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No action was recommended by the Insurance Agent.</p>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-heading">
              <h3 className="panel-title">Compliance position feeding the exposure model</h3>
              {overview?.assessment ? (
                <span className="panel-count">
                  {overview.assessment.complianceScore == null
                    ? 'Not verifiable'
                    : `${overview.assessment.complianceScore}%`}
                </span>
              ) : null}
            </div>
            {overview?.assessment ? (
              <p className="muted">
                {overview.checks?.filter((check) => check.status === 'Non-compliant').length ?? 0}{' '}
                non-compliant requirement(s) and{' '}
                {overview.checks?.filter((check) => check.status === 'Pending').length ?? 0} pending
                from the latest compliance run.
              </p>
            ) : (
              <p className="muted">No compliance assessment exists for this site yet.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
