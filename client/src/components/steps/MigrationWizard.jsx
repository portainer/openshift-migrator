import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { StepNav } from '../layout/StepNav';
import { Step1Connections } from './Step1Connections';
import { Step2Discover } from './Step2Discover';
import { Step3Preflight } from './Step3Preflight';
import { Step4Translate } from './Step4Translate';
import { Step5Migrate } from './Step5Migrate';
import { useMigration } from '../../store/migrationStore';
import styles from './MigrationWizard.module.css';

export function MigrationWizard() {
  const [step, setStep] = useState(1);
  const navigate = useNavigate();
  const { reset } = useMigration();

  // Always start fresh when the wizard mounts
  useEffect(() => { reset(); }, []);

  useEffect(() => {
    const handlePop = (e) => {
      e.preventDefault();
      if (step > 1) {
        setStep(s => s - 1);
        window.history.pushState(null, '', window.location.href);
      } else {
        navigate('/migrations');
      }
    };
    window.history.pushState(null, '', window.location.href);
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [step]);

  function goBack() {
    if (step > 1) setStep(s => s - 1);
    else navigate('/migrations');
  }

  return (
    <div className={styles.wizard}>
      <StepNav current={step} />
      <div className={styles.body}>
        {step === 1 && <Step1Connections onNext={() => setStep(2)} />}
        {step === 2 && <Step2Discover onNext={() => setStep(3)} onBack={goBack} />}
        {step === 3 && <Step3Preflight onNext={() => setStep(4)} onBack={goBack} />}
        {step === 4 && <Step4Translate onNext={() => setStep(5)} onBack={goBack} />}
        {step === 5 && <Step5Migrate onBack={goBack} />}
      </div>
    </div>
  );
}
