'use client';

import { useState, useRef, useEffect } from 'react';

interface CSVRow {
  JournalCode: string;
  JournalLib: string;
  EcritureNum: string;
  EcritureDate: string;
  CompteNum: string;
  CompteLib: string;
  CompAuxNum: string;
  CompAuxLib: string;
  PieceRef: string;
  PieceDate: string;
  EcritureLib: string;
  Debit: string;
  Credit: string;
  EcritureLet: string;
  DateLet: string;
  ValidDate: string;
  Montantdevise: string;
  Idevise: string;
}

interface AuditResult {
  id: number;
  name: string;
  description: string;
  query: string;
  results: Record<string, string | number>[];
  severity: 'high' | 'medium' | 'low';
}

interface Database {
  run: (query: string) => void;
  prepare: (query: string) => {
    run: (params: (string | number)[]) => void;
    step: () => boolean;
    getAsObject: () => Record<string, string | number>;
    free: () => void;
  };
}

interface SqlJsStatic {
  Database: new () => Database;
}

export default function Home() {
  const [previewData, setPreviewData] = useState<CSVRow[]>([]);
  const [database, setDatabase] = useState<Database | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [auditResults, setAuditResults] = useState<AuditResult[]>([]);
  const [expandedResult, setExpandedResult] = useState<number | null>(null);
  const [sqlJs, setSqlJs] = useState<SqlJsStatic | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const loadSqlJs = async () => {
      try {
        const windowWithSql = window as typeof window & {
          initSqlJs: (config: { locateFile: (file: string) => string }) => Promise<SqlJsStatic>;
        };
        const SQL = await windowWithSql.initSqlJs({
          locateFile: () => `/sql-wasm.wasm`
        });
        setSqlJs(SQL);
      } catch (error) {
        console.error('Error loading SQL.js:', error);
      }
    };
    loadSqlJs();
  }, []);

  const parseCSV = (text: string): CSVRow[] => {
    const lines = text.split('\n').filter(line => line.trim());
    const headers = lines[0].split(';').map(h => h.trim());
    
    return lines.slice(1).map(line => {
      const values = line.split(';').map(v => v.trim());
      const row: Record<string, string> = {};
      headers.forEach((header, index) => {
        row[header] = values[index] || '';
      });
      return row as unknown as CSVRow;
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setAuditResults([]);
    setExpandedResult(null);

    const text = await selectedFile.text();
    const data = parseCSV(text);
    setPreviewData(data.slice(0, 20));

    if (sqlJs && data.length > 0) {
      const db = new sqlJs.Database();
      
      db.run(`CREATE TABLE ecritures (
        JournalCode TEXT,
        JournalLib TEXT,
        EcritureNum TEXT,
        EcritureDate TEXT,
        CompteNum TEXT,
        CompteLib TEXT,
        CompAuxNum TEXT,
        CompAuxLib TEXT,
        PieceRef TEXT,
        PieceDate TEXT,
        EcritureLib TEXT,
        Debit TEXT,
        Credit TEXT,
        EcritureLet TEXT,
        DateLet TEXT,
        ValidDate TEXT,
        Montantdevise TEXT,
        Idevise TEXT
      )`);

      const stmt = db.prepare(`INSERT INTO ecritures VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      
      data.forEach(row => {
        stmt.run([
          row.JournalCode,
          row.JournalLib,
          row.EcritureNum,
          row.EcritureDate,
          row.CompteNum,
          row.CompteLib,
          row.CompAuxNum,
          row.CompAuxLib,
          row.PieceRef,
          row.PieceDate,
          row.EcritureLib,
          row.Debit,
          row.Credit,
          row.EcritureLet,
          row.DateLet,
          row.ValidDate,
          row.Montantdevise,
          row.Idevise
        ]);
      });
      
      stmt.free();
      setDatabase(db);
    }
  };

  const auditQueries: Omit<AuditResult, 'results' | 'id'>[] = [
    // Contrôles de cohérence comptable
    { name: 'Écritures non équilibrées', description: 'Écritures où Débit ≠ Crédit', severity: 'high', query: `SELECT EcritureNum, SUM(CAST(Debit AS REAL)) as total_debit, SUM(CAST(Credit AS REAL)) as total_credit FROM ecritures GROUP BY EcritureNum HAVING ABS(total_debit - total_credit) > 0.01` },
    { name: 'Montants négatifs au débit', description: 'Débits avec valeurs négatives', severity: 'high', query: `SELECT * FROM ecritures WHERE CAST(Debit AS REAL) < 0` },
    { name: 'Montants négatifs au crédit', description: 'Crédits avec valeurs négatives', severity: 'high', query: `SELECT * FROM ecritures WHERE CAST(Credit AS REAL) < 0` },
    { name: 'Doublons exacts', description: 'Écritures complètement identiques', severity: 'high', query: `SELECT EcritureNum, JournalCode, CompteNum, Debit, Credit, COUNT(*) as nb FROM ecritures GROUP BY EcritureNum, JournalCode, CompteNum, Debit, Credit, EcritureDate HAVING COUNT(*) > 1` },
    { name: 'Numéros d\'écriture dupliqués', description: 'Même numéro d\'écriture utilisé plusieurs fois', severity: 'medium', query: `SELECT EcritureNum, COUNT(DISTINCT EcritureDate) as nb_dates FROM ecritures GROUP BY EcritureNum HAVING nb_dates > 1` },
    
    // Contrôles sur les dates
    { name: 'Dates invalides (format)', description: 'Dates ne respectant pas le format AAAAMMJJ', severity: 'high', query: `SELECT * FROM ecritures WHERE LENGTH(EcritureDate) != 8 OR EcritureDate NOT GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'` },
    { name: 'Dates futures', description: 'Écritures datées dans le futur', severity: 'high', query: `SELECT * FROM ecritures WHERE EcritureDate > strftime('%Y%m%d', 'now')` },
    { name: 'Dates de pièce postérieures à l\'écriture', description: 'Date de pièce après date d\'écriture', severity: 'medium', query: `SELECT * FROM ecritures WHERE PieceDate > EcritureDate AND LENGTH(PieceDate) = 8` },
    { name: 'Écritures week-end', description: 'Écritures datées un samedi ou dimanche', severity: 'low', query: `SELECT * FROM ecritures WHERE CAST(strftime('%w', substr(EcritureDate,1,4)||'-'||substr(EcritureDate,5,2)||'-'||substr(EcritureDate,7,2)) AS INTEGER) IN (0,6)` },
    { name: 'Dates antérieures à 2000', description: 'Écritures avec dates suspectes (<2000)', severity: 'medium', query: `SELECT * FROM ecritures WHERE CAST(substr(EcritureDate,1,4) AS INTEGER) < 2000` },
    { name: 'Dates de validation manquantes', description: 'Écritures non validées', severity: 'low', query: `SELECT * FROM ecritures WHERE ValidDate = '' OR ValidDate IS NULL` },
    { name: 'Validation avant écriture', description: 'Date de validation antérieure à l\'écriture', severity: 'high', query: `SELECT * FROM ecritures WHERE ValidDate < EcritureDate AND LENGTH(ValidDate) = 8` },
    
    // Contrôles sur les comptes
    { name: 'Comptes inexistants', description: 'Numéros de compte vides', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum = '' OR CompteNum IS NULL` },
    { name: 'Libellés de compte manquants', description: 'Compte sans libellé', severity: 'medium', query: `SELECT * FROM ecritures WHERE (CompteLib = '' OR CompteLib IS NULL) AND CompteNum != ''` },
    { name: 'Incohérence compte/libellé', description: 'Même compte avec plusieurs libellés', severity: 'medium', query: `SELECT CompteNum, COUNT(DISTINCT CompteLib) as nb_libelles FROM ecritures GROUP BY CompteNum HAVING nb_libelles > 1` },
    { name: 'Comptes auxiliaires sans principal', description: 'Compte auxiliaire renseigné sans compte principal', severity: 'medium', query: `SELECT * FROM ecritures WHERE (CompAuxNum != '' AND CompAuxNum IS NOT NULL) AND (CompteNum = '' OR CompteNum IS NULL)` },
    { name: 'Comptes à 3 chiffres non autorisés', description: 'Comptes de classe invalides', severity: 'medium', query: `SELECT * FROM ecritures WHERE LENGTH(CompteNum) = 3 AND CompteNum NOT IN ('101','106','108','110','120','130','150','160','170','180')` },
    
    // Contrôles sur les montants
    { name: 'Montants suspects (>1M)', description: 'Montants inhabituellement élevés', severity: 'medium', query: `SELECT * FROM ecritures WHERE CAST(Debit AS REAL) > 1000000 OR CAST(Credit AS REAL) > 1000000` },
    { name: 'Montants ronds suspects', description: 'Trop de montants ronds (multiples de 1000)', severity: 'low', query: `SELECT * FROM ecritures WHERE (CAST(Debit AS REAL) % 1000 = 0 AND CAST(Debit AS REAL) > 0) OR (CAST(Credit AS REAL) % 1000 = 0 AND CAST(Credit AS REAL) > 0)` },
    { name: 'Montants identiques répétés', description: 'Même montant répété plusieurs fois', severity: 'low', query: `SELECT Debit, Credit, COUNT(*) as nb FROM ecritures WHERE CAST(Debit AS REAL) + CAST(Credit AS REAL) > 0 GROUP BY Debit, Credit HAVING COUNT(*) > 10` },
    { name: 'Zéros simultanés', description: 'Débit et crédit tous deux à zéro', severity: 'high', query: `SELECT * FROM ecritures WHERE CAST(Debit AS REAL) = 0 AND CAST(Credit AS REAL) = 0` },
    { name: 'Débits et crédits simultanés', description: 'Débit et crédit tous deux renseignés', severity: 'high', query: `SELECT * FROM ecritures WHERE CAST(Debit AS REAL) > 0 AND CAST(Credit AS REAL) > 0` },
    { name: 'Montants avec trop de décimales', description: 'Plus de 2 décimales', severity: 'low', query: `SELECT * FROM ecritures WHERE (Debit LIKE '%.____%' OR Credit LIKE '%.____%')` },
    
    // Contrôles sur les journaux
    { name: 'Code journal manquant', description: 'Écritures sans code journal', severity: 'high', query: `SELECT * FROM ecritures WHERE JournalCode = '' OR JournalCode IS NULL` },
    { name: 'Libellé journal manquant', description: 'Journal sans libellé', severity: 'medium', query: `SELECT * FROM ecritures WHERE (JournalLib = '' OR JournalLib IS NULL) AND JournalCode != ''` },
    { name: 'Incohérence journal/libellé', description: 'Même code journal avec plusieurs libellés', severity: 'medium', query: `SELECT JournalCode, COUNT(DISTINCT JournalLib) as nb FROM ecritures GROUP BY JournalCode HAVING nb > 1` },
    { name: 'Journaux mono-écriture', description: 'Journaux avec une seule écriture', severity: 'low', query: `SELECT JournalCode, COUNT(*) as nb FROM ecritures GROUP BY JournalCode HAVING nb = 1` },
    
    // Contrôles sur les pièces justificatives
    { name: 'Références de pièce manquantes', description: 'Écritures sans référence de pièce', severity: 'medium', query: `SELECT * FROM ecritures WHERE PieceRef = '' OR PieceRef IS NULL` },
    { name: 'Pièces avec montants déséquilibrés', description: 'Total débit ≠ crédit par pièce', severity: 'high', query: `SELECT PieceRef, SUM(CAST(Debit AS REAL)) as total_debit, SUM(CAST(Credit AS REAL)) as total_credit FROM ecritures WHERE PieceRef != '' GROUP BY PieceRef HAVING ABS(total_debit - total_credit) > 0.01` },
    { name: 'Pièces multi-journaux', description: 'Même pièce dans plusieurs journaux', severity: 'medium', query: `SELECT PieceRef, COUNT(DISTINCT JournalCode) as nb_journaux FROM ecritures WHERE PieceRef != '' GROUP BY PieceRef HAVING nb_journaux > 1` },
    
    // Contrôles sur les libellés
    { name: 'Libellés d\'écriture manquants', description: 'Écritures sans libellé', severity: 'medium', query: `SELECT * FROM ecritures WHERE EcritureLib = '' OR EcritureLib IS NULL` },
    { name: 'Libellés génériques suspects', description: 'Libellés trop courts ou génériques', severity: 'low', query: `SELECT * FROM ecritures WHERE LENGTH(EcritureLib) < 3` },
    { name: 'Libellés identiques répétés', description: 'Même libellé utilisé très souvent', severity: 'low', query: `SELECT EcritureLib, COUNT(*) as nb FROM ecritures GROUP BY EcritureLib HAVING COUNT(*) > 100` },
    
    // Contrôles de lettrage
    { name: 'Lettrage incomplet', description: 'Comptes lettrés avec solde non nul', severity: 'medium', query: `SELECT CompteNum, EcritureLet, SUM(CAST(Debit AS REAL)) as total_debit, SUM(CAST(Credit AS REAL)) as total_credit FROM ecritures WHERE EcritureLet != '' GROUP BY CompteNum, EcritureLet HAVING ABS(total_debit - total_credit) > 0.01` },
    { name: 'Date de lettrage manquante', description: 'Lettrage sans date', severity: 'low', query: `SELECT * FROM ecritures WHERE EcritureLet != '' AND (DateLet = '' OR DateLet IS NULL)` },
    { name: 'Date de lettrage avant écriture', description: 'Lettrage antérieur à l\'écriture', severity: 'medium', query: `SELECT * FROM ecritures WHERE DateLet < EcritureDate AND LENGTH(DateLet) = 8` },
    
    // Contrôles sur les devises
    { name: 'Montant devise sans code devise', description: 'Montant en devise sans identification', severity: 'medium', query: `SELECT * FROM ecritures WHERE (Montantdevise != '' AND Montantdevise != '0') AND (Idevise = '' OR Idevise IS NULL)` },
    { name: 'Code devise sans montant', description: 'Code devise sans montant correspondant', severity: 'medium', query: `SELECT * FROM ecritures WHERE (Idevise != '' AND Idevise IS NOT NULL) AND (Montantdevise = '' OR Montantdevise = '0')` },
    
    // Contrôles spécifiques comptabilité française
    { name: 'Comptes de bilan déséquilibrés', description: 'Déséquilibre sur comptes de classe 1-5', severity: 'high', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total_debit, SUM(CAST(Credit AS REAL)) as total_credit FROM ecritures WHERE substr(CompteNum,1,1) IN ('1','2','3','4','5') GROUP BY CompteNum HAVING ABS(total_debit - total_credit) > 0.01` },
    { name: 'Comptes de gestion (classe 6-7) lettrés', description: 'Lettrage anormal sur comptes de charges/produits', severity: 'medium', query: `SELECT * FROM ecritures WHERE substr(CompteNum,1,1) IN ('6','7') AND EcritureLet != ''` },
    { name: 'Compte 512 (banque) avec montants ronds', description: 'Banque avec trop de montants ronds', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '512%' AND ((CAST(Debit AS REAL) % 100 = 0 AND CAST(Debit AS REAL) > 0) OR (CAST(Credit AS REAL) % 100 = 0 AND CAST(Credit AS REAL) > 0))` },
    { name: 'Compte 530 (caisse) avec gros montants', description: 'Caisse avec montants suspects (>5000)', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '530%' AND (CAST(Debit AS REAL) > 5000 OR CAST(Credit AS REAL) > 5000)` },
    { name: 'Comptes 401 (fournisseurs) débiteurs', description: 'Fournisseurs en position débitrice', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '401%' GROUP BY CompteNum HAVING solde > 0` },
    { name: 'Comptes 411 (clients) créditeurs', description: 'Clients en position créditrice', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '411%' GROUP BY CompteNum HAVING solde < 0` },
    { name: 'TVA collectée sans produit', description: 'TVA collectée sans vente associée', severity: 'medium', query: `SELECT e1.* FROM ecritures e1 WHERE CompteNum LIKE '4457%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND substr(e2.CompteNum,1,1) = '7')` },
    { name: 'TVA déductible sans charge', description: 'TVA déductible sans achat associé', severity: 'medium', query: `SELECT e1.* FROM ecritures e1 WHERE CompteNum LIKE '4456%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND substr(e2.CompteNum,1,1) = '6')` },
    
    // Contrôles de séquence et numérotation
    { name: 'Séquence numéros interrompue', description: 'Trous dans la numérotation', severity: 'low', query: `SELECT e1.EcritureNum as num_precedent, e2.EcritureNum as num_suivant FROM ecritures e1, ecritures e2 WHERE e1.EcritureNum < e2.EcritureNum AND NOT EXISTS (SELECT 1 FROM ecritures e3 WHERE e3.EcritureNum > e1.EcritureNum AND e3.EcritureNum < e2.EcritureNum) AND CAST(e2.EcritureNum AS INTEGER) - CAST(e1.EcritureNum AS INTEGER) > 1 LIMIT 20` },
    { name: 'Numéros non numériques', description: 'Numéros d\'écriture non numériques', severity: 'medium', query: `SELECT * FROM ecritures WHERE EcritureNum NOT GLOB '[0-9]*'` },
    
    // Contrôles temporels et patterns
    { name: 'Écritures concentrées fin de mois', description: 'Trop d\'écritures les derniers jours', severity: 'low', query: `SELECT substr(EcritureDate,1,6) as mois, COUNT(*) as nb FROM ecritures WHERE CAST(substr(EcritureDate,7,2) AS INTEGER) >= 28 GROUP BY substr(EcritureDate,1,6) HAVING nb > (SELECT COUNT(*) * 0.5 FROM ecritures e2 WHERE substr(e2.EcritureDate,1,6) = mois)` },
    { name: 'Écritures le 31/12', description: 'Écritures de dernière minute fin d\'année', severity: 'low', query: `SELECT * FROM ecritures WHERE substr(EcritureDate,5,4) = '1231'` },
    { name: 'Modifications après clôture', description: 'Écritures validées après la période', severity: 'high', query: `SELECT * FROM ecritures WHERE substr(ValidDate,1,4) > substr(EcritureDate,1,4) AND LENGTH(ValidDate) = 8` },
    
    // Contrôles de cohérence métier
    { name: 'Salaires sans charges sociales', description: 'Compte 641 sans 645', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '641%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.CompteNum LIKE '645%')` },
    { name: 'Amortissements sans dotation', description: 'Compte 28 sans compte 681', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '28%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.CompteNum LIKE '681%')` },
    { name: 'Provisions sans dotation', description: 'Compte 15 sans compte 681/687', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '15%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND (e2.CompteNum LIKE '681%' OR e2.CompteNum LIKE '687%'))` },
    
    // Contrôles sur les écritures de régularisation
    { name: 'Comptes 47 (régularisation) importants', description: 'Comptes transitoires avec gros montants', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '47%' AND (CAST(Debit AS REAL) > 10000 OR CAST(Credit AS REAL) > 10000)` },
    { name: 'Comptes 58 (virements internes) non soldés', description: 'Virements internes non équilibrés', severity: 'high', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '58%' GROUP BY CompteNum HAVING ABS(solde) > 0.01` },
    
    // Contrôles sur les anomalies de saisie
    { name: 'Espaces en début/fin de champ', description: 'Espaces parasites dans les données', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum != trim(CompteNum) OR JournalCode != trim(JournalCode) LIMIT 20` },
    { name: 'Caractères spéciaux suspects', description: 'Caractères non standard dans les montants', severity: 'medium', query: `SELECT * FROM ecritures WHERE (Debit GLOB '*[^0-9.]*' AND Debit != '') OR (Credit GLOB '*[^0-9.]*' AND Credit != '')` },
    
    // Contrôles statistiques
    { name: 'Écritures sans variation', description: 'Périodes sans activité', severity: 'low', query: `SELECT substr(EcritureDate,1,6) as mois, COUNT(*) as nb FROM ecritures GROUP BY substr(EcritureDate,1,6) HAVING nb < 10` },
    { name: 'Pics d\'activité suspects', description: 'Journées avec activité anormale', severity: 'low', query: `SELECT EcritureDate, COUNT(*) as nb FROM ecritures GROUP BY EcritureDate HAVING nb > (SELECT AVG(cnt) * 5 FROM (SELECT COUNT(*) as cnt FROM ecritures GROUP BY EcritureDate))` },
    
    // Contrôles de cohérence inter-écritures
    { name: 'Écritures orphelines', description: 'Numéros d\'écriture uniques', severity: 'medium', query: `SELECT EcritureNum, COUNT(*) as nb FROM ecritures GROUP BY EcritureNum HAVING nb = 1` },
    { name: 'Écritures trop complexes', description: 'Plus de 20 lignes par écriture', severity: 'low', query: `SELECT EcritureNum, COUNT(*) as nb FROM ecritures GROUP BY EcritureNum HAVING nb > 20` },
    
    // Contrôles sur les comptes d\'attente
    { name: 'Compte 471 (attente) utilisé', description: 'Utilisation de comptes d\'attente', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '471%'` },
    { name: 'Compte 380 (en-cours) non soldé', description: 'En-cours non apurés', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '380%' GROUP BY CompteNum HAVING ABS(solde) > 0.01` },
    
    // Contrôles sur les rapprochements bancaires
    { name: 'Banque sans numéro auxiliaire', description: 'Compte 512 sans détail auxiliaire', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '512%' AND (CompAuxNum = '' OR CompAuxNum IS NULL)` },
    
    // Contrôles sur les immobilisations
    { name: 'Immobilisations classe 2 sans amortissement', description: 'Comptes 21x sans 28x', severity: 'medium', query: `SELECT DISTINCT e1.CompteNum FROM ecritures e1 WHERE e1.CompteNum LIKE '21%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE '28' || substr(e1.CompteNum,3) = substr(e2.CompteNum,1,LENGTH(e1.CompteNum)))` },
    
    // Contrôles sur les emprunts
    { name: 'Emprunts sans intérêts', description: 'Compte 164 sans compte 661', severity: 'low', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '164%' AND CAST(e1.Credit AS REAL) > 0 AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE substr(e2.EcritureDate,1,6) = substr(e1.EcritureDate,1,6) AND e2.CompteNum LIKE '661%')` },
    
    // Contrôles sur les subventions
    { name: 'Subventions reçues sans produit', description: 'Compte 131 sans compte 74', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '131%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.CompteNum LIKE '74%')` },
    
    // Contrôles sur les stocks
    { name: 'Variations de stocks négatives', description: 'Stocks négatifs (compte 3)', severity: 'high', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE substr(CompteNum,1,1) = '3' GROUP BY CompteNum HAVING solde < 0` },
    
    // Contrôles sur les rapports de gestion
    { name: 'Ratio charges/produits anormal', description: 'Déséquilibre charges/produits > 30%', severity: 'medium', query: `SELECT 'Analyse' as type, SUM(CASE WHEN substr(CompteNum,1,1)='6' THEN CAST(Debit AS REAL) ELSE 0 END) as charges, SUM(CASE WHEN substr(CompteNum,1,1)='7' THEN CAST(Credit AS REAL) ELSE 0 END) as produits FROM ecritures HAVING ABS(charges - produits) / (charges + produits) > 0.3` },
    
    // Contrôles sur les comptes de liaison
    { name: 'Comptes de liaison non soldés', description: 'Comptes 18x avec solde', severity: 'high', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '18%' GROUP BY CompteNum HAVING ABS(solde) > 0.01` },
    
    // Contrôles sur les comptes de résultat
    { name: 'Compte 12 utilisé hors clôture', description: 'Résultat de l\'exercice en cours d\'année', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '12%' AND substr(EcritureDate,5,4) != '1231'` },
    
    // Contrôles sur les opérations diverses
    { name: 'Journal OD trop utilisé', description: 'Trop d\'opérations diverses', severity: 'low', query: `SELECT JournalCode, COUNT(*) as nb FROM ecritures WHERE JournalCode IN ('OD','DIV') GROUP BY JournalCode HAVING nb > (SELECT COUNT(*) * 0.1 FROM ecritures)` },
    
    // Contrôles de fraude potentielle
    { name: 'Montants juste sous seuil', description: 'Montants proches de seuils (9900-9999)', severity: 'medium', query: `SELECT * FROM ecritures WHERE (CAST(Debit AS REAL) BETWEEN 9900 AND 9999) OR (CAST(Credit AS REAL) BETWEEN 9900 AND 9999)` },
    { name: 'Écritures le même jour validation', description: 'Validation le jour même (suspect)', severity: 'low', query: `SELECT * FROM ecritures WHERE EcritureDate = ValidDate AND LENGTH(ValidDate) = 8` },
    { name: 'Fournisseurs/clients homonymes', description: 'Tiers avec noms similaires', severity: 'medium', query: `SELECT CompAuxLib, COUNT(DISTINCT CompAuxNum) as nb FROM ecritures WHERE CompAuxLib != '' GROUP BY CompAuxLib HAVING nb > 1` },
    { name: 'Comptes fournisseurs avec RIB client', description: 'Incohérence tiers/compte', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '401%' AND CompAuxLib LIKE '%CLIENT%'` },
    { name: 'Comptes clients avec RIB fournisseur', description: 'Incohérence tiers/compte', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '411%' AND CompAuxLib LIKE '%FOURNISSEUR%'` },
    
    // Contrôles sur les écarts de conversion
    { name: 'Écarts de conversion sans devise', description: 'Compte 476/477 sans devises', severity: 'medium', query: `SELECT e1.* FROM ecritures e1 WHERE (e1.CompteNum LIKE '476%' OR e1.CompteNum LIKE '477%') AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.Idevise != '')` },
    
    // Contrôles sur les abandons de créances
    { name: 'Abandons de créances suspects', description: 'Compte 654 sans justification', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '654%' AND CAST(Debit AS REAL) > 1000` },
    
    // Contrôles sur les dons et subventions
    { name: 'Dons importants', description: 'Compte 657 avec gros montants', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '657%' AND CAST(Debit AS REAL) > 5000` },
    
    // Contrôles sur les amendes et pénalités
    { name: 'Amendes et pénalités', description: 'Compte 671 utilisé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '671%'` },
    
    // Contrôles sur les charges exceptionnelles
    { name: 'Charges exceptionnelles élevées', description: 'Compte 67 avec montants suspects', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '67%' AND CAST(Debit AS REAL) > 10000` },
    
    // Contrôles sur les produits exceptionnels
    { name: 'Produits exceptionnels élevés', description: 'Compte 77 avec montants suspects', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '77%' AND CAST(Credit AS REAL) > 10000` },
    
    // Contrôles sur les prélèvements personnels
    { name: 'Compte de l\'exploitant', description: 'Compte 108 utilisé fréquemment', severity: 'medium', query: `SELECT COUNT(*) as nb FROM ecritures WHERE CompteNum LIKE '108%' HAVING nb > 12` },
    
    // Contrôles sur les créances douteuses
    { name: 'Clients douteux non provisionnés', description: 'Compte 416 sans provision 491', severity: 'high', query: `SELECT DISTINCT e1.CompAuxNum FROM ecritures e1 WHERE e1.CompteNum LIKE '416%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.CompAuxNum = e1.CompAuxNum AND e2.CompteNum LIKE '491%')` },
    
    // Contrôles sur les avances et acomptes
    { name: 'Avances sans facture finale', description: 'Compte 4091/4191 anciens', severity: 'medium', query: `SELECT CompteNum, CompAuxNum, MIN(EcritureDate) as premiere_avance FROM ecritures WHERE (CompteNum LIKE '4091%' OR CompteNum LIKE '4191%') GROUP BY CompteNum, CompAuxNum HAVING CAST(substr(premiere_avance,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER)` },
    
    // Contrôles sur les écritures de paie
    { name: 'Paie sans charges', description: 'Salaires nets sans charges', severity: 'high', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '421%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.CompteNum LIKE '43%')` },
    { name: 'Charges sociales sans salaire', description: 'Organismes sociaux sans salaire', severity: 'high', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '43%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND (e2.CompteNum LIKE '421%' OR e2.CompteNum LIKE '641%'))` },
    
    // Contrôles sur les effets de commerce
    { name: 'Effets à payer échus', description: 'Compte 403/404 anciens', severity: 'high', query: `SELECT * FROM ecritures WHERE (CompteNum LIKE '403%' OR CompteNum LIKE '404%') AND CAST(substr(PieceDate,1,4)||substr(PieceDate,5,2)||substr(PieceDate,7,2) AS INTEGER) < CAST(strftime('%Y%m%d','now','-90 days') AS INTEGER)` },
    { name: 'Effets à recevoir échus', description: 'Compte 413/414 anciens', severity: 'high', query: `SELECT * FROM ecritures WHERE (CompteNum LIKE '413%' OR CompteNum LIKE '414%') AND CAST(substr(PieceDate,1,4)||substr(PieceDate,5,2)||substr(PieceDate,7,2) AS INTEGER) < CAST(strftime('%Y%m%d','now','-90 days') AS INTEGER)` },
    
    // Contrôles sur les créances et dettes fiscales
    { name: 'TVA à décaisser ancienne', description: 'TVA due depuis >90j', severity: 'high', query: `SELECT CompteNum, MIN(EcritureDate) as plus_ancienne FROM ecritures WHERE CompteNum LIKE '4455%' AND CAST(Credit AS REAL) > 0 GROUP BY CompteNum HAVING CAST(substr(plus_ancienne,1,4)||substr(plus_ancienne,5,2)||substr(plus_ancienne,7,2) AS INTEGER) < CAST(strftime('%Y%m%d','now','-90 days') AS INTEGER)` },
    { name: 'IS à payer ancien', description: 'Impôt société dû depuis longtemps', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '444%' AND CAST(Credit AS REAL) > 0 AND CAST(substr(EcritureDate,1,4)||substr(EcritureDate,5,2)||substr(EcritureDate,7,2) AS INTEGER) < CAST(strftime('%Y%m%d','now','-180 days') AS INTEGER)` },
    
    // Contrôles sur les charges constatées d'avance
    { name: 'CCA sans régularisation', description: 'Compte 486 non apuré', severity: 'medium', query: `SELECT CompteNum, MIN(EcritureDate) as date_initiale FROM ecritures WHERE CompteNum LIKE '486%' GROUP BY CompteNum HAVING CAST(substr(date_initiale,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER) - 1` },
    
    // Contrôles sur les produits constatés d'avance
    { name: 'PCA sans régularisation', description: 'Compte 487 non apuré', severity: 'medium', query: `SELECT CompteNum, MIN(EcritureDate) as date_initiale FROM ecritures WHERE CompteNum LIKE '487%' GROUP BY CompteNum HAVING CAST(substr(date_initiale,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER) - 1` },
    
    // Contrôles sur les charges à payer
    { name: 'Charges à payer non régularisées', description: 'Compte 408/418/428/438/448/458/468 anciens', severity: 'medium', query: `SELECT * FROM ecritures WHERE (CompteNum LIKE '408%' OR CompteNum LIKE '418%' OR CompteNum LIKE '428%' OR CompteNum LIKE '438%' OR CompteNum LIKE '448%' OR CompteNum LIKE '458%' OR CompteNum LIKE '468%') AND CAST(substr(EcritureDate,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER)` },
    
    // Contrôles sur les produits à recevoir
    { name: 'Produits à recevoir non régularisés', description: 'Compte 417/427/437/447/467 anciens', severity: 'medium', query: `SELECT * FROM ecritures WHERE (CompteNum LIKE '417%' OR CompteNum LIKE '427%' OR CompteNum LIKE '437%' OR CompteNum LIKE '447%' OR CompteNum LIKE '467%') AND CAST(substr(EcritureDate,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER)` },
    
    // Contrôles finaux sur la cohérence globale
    { name: 'Balance générale déséquilibrée', description: 'Total général débit ≠ crédit', severity: 'high', query: `SELECT SUM(CAST(Debit AS REAL)) as total_debit, SUM(CAST(Credit AS REAL)) as total_credit FROM ecritures HAVING ABS(total_debit - total_credit) > 0.01` },
    { name: 'Comptes avec soldes anormaux', description: 'Comptes avec sens inhabituel', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE (substr(CompteNum,1,1) IN ('1','2','6') AND SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) < 0) OR (substr(CompteNum,1,1) IN ('4','5','7') AND SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) > 0) GROUP BY CompteNum` },
    
    // Contrôles complémentaires
    { name: 'Écritures avec caractères non-ASCII', description: 'Caractères spéciaux suspects', severity: 'low', query: `SELECT * FROM ecritures WHERE EcritureLib GLOB '*[^A-Za-z0-9 àâäéèêëïîôöùûüÿæœçÀÂÄÉÈÊËÏÎÔÖÙÛÜŸÆŒÇ.,;:!?()-]*' LIMIT 20` },
    { name: 'Journaux sans activité récente', description: 'Journaux inactifs depuis >1 an', severity: 'low', query: `SELECT JournalCode, MAX(EcritureDate) as derniere_ecriture FROM ecritures GROUP BY JournalCode HAVING CAST(substr(derniere_ecriture,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER) - 1` },
    { name: 'Tiers avec activité unique', description: 'Comptes auxiliaires avec 1 seule opération', severity: 'low', query: `SELECT CompAuxNum, CompAuxLib, COUNT(*) as nb FROM ecritures WHERE CompAuxNum != '' GROUP BY CompAuxNum HAVING nb = 1` },
    { name: 'Comptes jamais lettrés', description: 'Comptes tiers sans lettrage', severity: 'low', query: `SELECT DISTINCT CompteNum FROM ecritures WHERE (CompteNum LIKE '401%' OR CompteNum LIKE '411%') AND CompteNum NOT IN (SELECT DISTINCT CompteNum FROM ecritures WHERE EcritureLet != '')` },
    { name: 'Écritures de régularisation tardives', description: 'Écritures N saisies en N+1', severity: 'medium', query: `SELECT * FROM ecritures WHERE CAST(substr(EcritureDate,1,4) AS INTEGER) < CAST(substr(ValidDate,1,4) AS INTEGER) AND LENGTH(ValidDate) = 8` },
    { name: 'Numéros de pièce très longs', description: 'Références suspectes (>20 car.)', severity: 'low', query: `SELECT * FROM ecritures WHERE LENGTH(PieceRef) > 20` },
    { name: 'Libellés en majuscules uniquement', description: 'Libellés suspects (tout en maj)', severity: 'low', query: `SELECT * FROM ecritures WHERE EcritureLib = UPPER(EcritureLib) AND LENGTH(EcritureLib) > 5 LIMIT 20` },
    { name: 'Montants avec virgule au lieu de point', description: 'Erreur de format décimal', severity: 'high', query: `SELECT * FROM ecritures WHERE Debit LIKE '%,%' OR Credit LIKE '%,%'` },
    { name: 'Doublons sur même date/montant', description: 'Possibles saisies en double', severity: 'medium', query: `SELECT EcritureDate, CompteNum, Debit, Credit, COUNT(*) as nb FROM ecritures WHERE CAST(Debit AS REAL) + CAST(Credit AS REAL) > 0 GROUP BY EcritureDate, CompteNum, Debit, Credit HAVING COUNT(*) > 1` },
    { name: 'Comptes de bilan dans journal de ventes', description: 'Incohérence journal/nature compte', severity: 'medium', query: `SELECT * FROM ecritures WHERE JournalCode IN ('VE','VT') AND substr(CompteNum,1,1) NOT IN ('4','5','7','6')` },
    { name: 'Comptes de bilan dans journal d\'achats', description: 'Incohérence journal/nature compte', severity: 'medium', query: `SELECT * FROM ecritures WHERE JournalCode IN ('AC','HA') AND substr(CompteNum,1,1) NOT IN ('4','5','6')` },
    { name: 'Montants identiques débit/crédit ligne', description: 'Ligne avec montant des 2 côtés', severity: 'high', query: `SELECT * FROM ecritures WHERE CAST(Debit AS REAL) = CAST(Credit AS REAL) AND CAST(Debit AS REAL) > 0` },
    { name: 'Séquences suspectes de montants', description: 'Montants en progression arithmétique', severity: 'medium', query: `SELECT e1.EcritureDate, e1.CompteNum, e1.Debit FROM ecritures e1, ecritures e2, ecritures e3 WHERE e1.CompteNum = e2.CompteNum AND e2.CompteNum = e3.CompteNum AND CAST(e1.Debit AS REAL) > 0 AND CAST(e2.Debit AS REAL) - CAST(e1.Debit AS REAL) = CAST(e3.Debit AS REAL) - CAST(e2.Debit AS REAL) LIMIT 20` },
    { name: 'Taux de TVA suspects', description: 'TVA ne correspondant pas aux taux légaux', severity: 'high', query: `SELECT e1.*, e2.CompteNum as compte_tva, ROUND(CAST(e2.Credit AS REAL) / CAST(e1.Credit AS REAL) * 100, 2) as taux FROM ecritures e1, ecritures e2 WHERE e1.EcritureNum = e2.EcritureNum AND e1.CompteNum LIKE '7%' AND e2.CompteNum LIKE '4457%' AND CAST(e1.Credit AS REAL) > 0 AND ROUND(CAST(e2.Credit AS REAL) / CAST(e1.Credit AS REAL) * 100, 1) NOT IN (20.0, 10.0, 5.5, 2.1) LIMIT 20` },
    { name: 'Écritures de clôture/réouverture', description: 'Utilisation compte 89', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '89%'` },
    { name: 'Reports à nouveau incohérents', description: 'Compte 11 utilisé hors début exercice', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '11%' AND substr(EcritureDate,5,4) NOT IN ('0101','0102','0103')` },
    { name: 'Comptes de bilan mouvementés', description: 'Trop de mouvements sur capitaux propres', severity: 'low', query: `SELECT CompteNum, COUNT(*) as nb FROM ecritures WHERE CompteNum LIKE '10%' GROUP BY CompteNum HAVING nb > 10` },
    { name: 'Affacturage sans retraitement', description: 'Compte 419 suspect', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '4191%'` },
    { name: 'Crédit-bail sans retraitement', description: 'Compte 612 avec gros montants', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '612%' AND CAST(Debit AS REAL) > 50000` },
    { name: 'Escomptes accordés/obtenus', description: 'Comptes 665/765 utilisés', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '665%' OR CompteNum LIKE '765%'` },
    { name: 'Comptes de personnel autres', description: 'Compte 42x autres que 421', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '42%' AND CompteNum NOT LIKE '421%' AND CompteNum NOT LIKE '425%'` },
    { name: 'Retenues de garantie', description: 'Compte 4196/4096 mouvementé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '4196%' OR CompteNum LIKE '4096%'` },
    { name: 'Avoirs sans facture d\'origine', description: 'Avoirs isolés', severity: 'medium', query: `SELECT * FROM ecritures WHERE (PieceRef LIKE '%AVOIR%' OR EcritureLib LIKE '%AVOIR%') AND (CompteNum LIKE '411%' OR CompteNum LIKE '401%')` },
    { name: 'Factures sans numéro', description: 'Pièces sans référence unique', severity: 'medium', query: `SELECT DISTINCT PieceRef FROM ecritures WHERE PieceRef IN ('FACTURE','FAC','FC','INV') OR PieceRef GLOB '*[^0-9]*[^0-9]*'` },
    { name: 'Engagements hors bilan', description: 'Comptes classe 8 utilisés', severity: 'low', query: `SELECT * FROM ecritures WHERE substr(CompteNum,1,1) = '8'` },
    { name: 'Comptes de bilan avec lettrage', description: 'Lettrage sur comptes non-tiers', severity: 'medium', query: `SELECT * FROM ecritures WHERE EcritureLet != '' AND substr(CompteNum,1,1) NOT IN ('4')` },
    { name: 'Écritures sans journal identifiable', description: 'Codes journaux non standard', severity: 'medium', query: `SELECT DISTINCT JournalCode FROM ecritures WHERE LENGTH(JournalCode) > 4 OR JournalCode NOT GLOB '[A-Z][A-Z]*'` },
    { name: 'Tiers avec comptes multiples', description: 'Même tiers sur plusieurs comptes', severity: 'low', query: `SELECT CompAuxLib, COUNT(DISTINCT CompteNum) as nb_comptes FROM ecritures WHERE CompAuxLib != '' GROUP BY CompAuxLib HAVING nb_comptes > 1` },
    { name: 'Comptes auxiliaires génériques', description: 'Tiers avec noms suspects', severity: 'low', query: `SELECT DISTINCT CompAuxLib FROM ecritures WHERE CompAuxLib IN ('DIVERS','CLIENT','FOURNISSEUR','AUTRE','XXX','TEST','INCONNU')` },
    { name: 'Écritures de paie multiples par mois', description: 'Plus d\'une paie par mois', severity: 'low', query: `SELECT substr(EcritureDate,1,6) as mois, COUNT(DISTINCT EcritureNum) as nb_paies FROM ecritures WHERE CompteNum LIKE '421%' GROUP BY substr(EcritureDate,1,6) HAVING nb_paies > 2` },
    { name: 'Valeurs mobilières de placement', description: 'Compte 50 mouvementé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '50%'` },
    { name: 'Comptes bloqués réglementaires', description: 'Comptes qui ne devraient pas être utilisés', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum IN ('455','456','457','458')` },
    { name: 'Solde intermédiaire de gestion', description: 'Incohérence marge commerciale', severity: 'medium', query: `SELECT 'Marge commerciale' as indicateur, (SELECT SUM(CAST(Credit AS REAL)) FROM ecritures WHERE CompteNum LIKE '70%') as ventes_marchandises, (SELECT SUM(CAST(Debit AS REAL)) FROM ecritures WHERE CompteNum LIKE '607%') as achats_marchandises` },
    { name: 'Mouvements compte capital', description: 'Compte 101 mouvementé hors apports', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '101%' AND substr(EcritureDate,5,4) NOT IN ('0101','0102','0103','1230','1231')` },
    { name: 'Réserves distribuées', description: 'Compte 106 au crédit', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '106%' AND CAST(Credit AS REAL) > 0` },
    { name: 'Subventions d\'investissement', description: 'Compte 13 sans quote-part 777', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '131%' AND CAST(substr(e1.EcritureDate,1,4) AS INTEGER) >= CAST(strftime('%Y','now') AS INTEGER) - 1 AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.CompteNum LIKE '777%')` },
    { name: 'Provisions pour risques excessives', description: 'Compte 151 avec montants importants', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Credit AS REAL)) as provision FROM ecritures WHERE CompteNum LIKE '151%' GROUP BY CompteNum HAVING provision > 100000` },
    { name: 'Dettes fiscales latentes', description: 'Compte 444 créditeur important', severity: 'high', query: `SELECT '444' as compte, SUM(CAST(Credit AS REAL) - CAST(Debit AS REAL)) as solde_credit FROM ecritures WHERE CompteNum LIKE '444%' HAVING solde_credit > 10000` },
    { name: 'Charges sociales en retard', description: 'Compte 43x créditeur ancien', severity: 'high', query: `SELECT CompteNum, MIN(EcritureDate) as plus_ancien FROM ecritures WHERE CompteNum LIKE '43%' AND CAST(Credit AS REAL) > CAST(Debit AS REAL) GROUP BY CompteNum HAVING CAST(substr(plus_ancien,1,4)||substr(plus_ancien,5,2)||substr(plus_ancien,7,2) AS INTEGER) < CAST(strftime('%Y%m%d','now','-60 days') AS INTEGER)` },
    { name: 'Frais de constitution non amortis', description: 'Compte 201 avec solde', severity: 'low', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL) - CAST(Credit AS REAL)) as solde FROM ecritures WHERE CompteNum LIKE '201%' GROUP BY CompteNum HAVING solde > 0` },
    { name: 'Concessions et brevets', description: 'Compte 205 mouvementé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '205%'` },
    { name: 'Fonds commercial', description: 'Compte 207 présent', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '207%'` },
    { name: 'Immobilisations en cours longues', description: 'Compte 23 ancien non transféré', severity: 'medium', query: `SELECT CompteNum, MIN(EcritureDate) as debut FROM ecritures WHERE CompteNum LIKE '23%' GROUP BY CompteNum HAVING CAST(substr(debut,1,4) AS INTEGER) < CAST(strftime('%Y','now') AS INTEGER) - 2` },
    { name: 'Participations avec résultat négatif', description: 'Compte 261/266 sans provision 2966', severity: 'medium', query: `SELECT DISTINCT e1.CompteNum FROM ecritures e1 WHERE (e1.CompteNum LIKE '261%' OR e1.CompteNum LIKE '266%') AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.CompteNum LIKE '2966%')` },
    { name: 'Créances rattachées dépréciées', description: 'Compte 267 sans provision 2967', severity: 'medium', query: `SELECT DISTINCT e1.CompteNum FROM ecritures e1 WHERE e1.CompteNum LIKE '267%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.CompteNum LIKE '2967%')` },
    { name: 'Prêts au personnel', description: 'Compte 274 mouvementé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '274%'` },
    { name: 'Opérations de pension', description: 'Compte 379 utilisé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '379%'` },
    { name: 'Rabais remises ristournes', description: 'Comptes RRR utilisés', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '609%' OR CompteNum LIKE '619%' OR CompteNum LIKE '629%' OR CompteNum LIKE '709%'` },
    { name: 'Variations de stocks exercice', description: 'Comptes 603 sans contrepartie', severity: 'medium', query: `SELECT e1.* FROM ecritures e1 WHERE e1.CompteNum LIKE '603%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.EcritureNum = e1.EcritureNum AND e2.CompteNum LIKE '3%')` },
    { name: 'Achats stockés de matières', description: 'Compte 601 sans mouvement stock', severity: 'medium', query: `SELECT DISTINCT e1.EcritureNum FROM ecritures e1 WHERE e1.CompteNum LIKE '601%' AND NOT EXISTS (SELECT 1 FROM ecritures e2 WHERE e2.CompteNum LIKE '31%')` },
    { name: 'Redevances de crédit-bail', description: 'Compte 6122 mouvementé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '6122%'` },
    { name: 'Locations et charges locatives', description: 'Compte 613/614 importants', severity: 'low', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '613%' OR CompteNum LIKE '614%' GROUP BY CompteNum HAVING total > 50000` },
    { name: 'Entretien et réparations importants', description: 'Compte 615 élevé', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '615%' GROUP BY CompteNum HAVING total > 20000` },
    { name: 'Assurances', description: 'Compte 616 avec montants suspects', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '616%' AND CAST(Debit AS REAL) > 10000` },
    { name: 'Honoraires importants', description: 'Compte 622 élevé', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '622%' AND CAST(Debit AS REAL) > 5000` },
    { name: 'Publicité et relations publiques', description: 'Compte 623 important', severity: 'low', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '623%' GROUP BY CompteNum HAVING total > 20000` },
    { name: 'Transports de biens', description: 'Compte 624 vérifié', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '624%' AND CAST(Debit AS REAL) > 2000` },
    { name: 'Déplacements et missions', description: 'Compte 625 suspect', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '625%' AND CAST(Debit AS REAL) > 3000` },
    { name: 'Frais postaux et télécommunications', description: 'Compte 626 vérifié', severity: 'low', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '626%' GROUP BY CompteNum HAVING total > 5000` },
    { name: 'Services bancaires élevés', description: 'Compte 627 important', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '627%' GROUP BY CompteNum HAVING total > 3000` },
    { name: 'Charges sociales incohérentes', description: 'Ratio charges/salaires anormal', severity: 'high', query: `SELECT (SELECT SUM(CAST(Debit AS REAL)) FROM ecritures WHERE CompteNum LIKE '64%') as total_personnel, (SELECT SUM(CAST(Debit AS REAL)) FROM ecritures WHERE CompteNum LIKE '641%') as salaires, (SELECT SUM(CAST(Debit AS REAL)) FROM ecritures WHERE CompteNum LIKE '645%') as charges_sociales` },
    { name: 'Intérêts des emprunts élevés', description: 'Compte 661 important', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '661%' GROUP BY CompteNum HAVING total > 10000` },
    { name: 'Pertes sur créances irrécouvrables', description: 'Compte 6714 mouvementé', severity: 'high', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '6714%' AND CAST(Debit AS REAL) > 1000` },
    { name: 'Impôts et taxes importants', description: 'Compte 63 élevé', severity: 'medium', query: `SELECT CompteNum, SUM(CAST(Debit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '63%' GROUP BY CompteNum HAVING total > 10000` },
    { name: 'Ventes de marchandises', description: 'Contrôle cohérence compte 707', severity: 'low', query: `SELECT CompteNum, SUM(CAST(Credit AS REAL)) as total FROM ecritures WHERE CompteNum LIKE '707%' GROUP BY CompteNum` },
    { name: 'Production immobilisée', description: 'Compte 72 utilisé', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '72%'` },
    { name: 'Reprises sur provisions', description: 'Comptes 781/787/797 contrôlés', severity: 'low', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '781%' OR CompteNum LIKE '787%' OR CompteNum LIKE '797%'` },
    { name: 'Transferts de charges', description: 'Compte 791 utilisé', severity: 'medium', query: `SELECT * FROM ecritures WHERE CompteNum LIKE '791%'` },
    { name: 'Contrepartie exercice précédent', description: 'Écritures AN (à nouveau)', severity: 'low', query: `SELECT * FROM ecritures WHERE JournalCode = 'AN'` },
    { name: 'Simulation générale', description: 'Résumé statistique global', severity: 'low', query: `SELECT COUNT(*) as nb_ecritures, COUNT(DISTINCT EcritureNum) as nb_numeros, COUNT(DISTINCT JournalCode) as nb_journaux, COUNT(DISTINCT CompteNum) as nb_comptes, MIN(EcritureDate) as premiere_date, MAX(EcritureDate) as derniere_date FROM ecritures` }
  ];

  const runAudits = async () => {
    if (!database) return;

    setIsLoading(true);
    setProgress(0);
    const results: AuditResult[] = [];

    for (let i = 0; i < auditQueries.length; i++) {
      const audit = auditQueries[i];
      try {
        const stmt = database.prepare(audit.query);
        const queryResults: Record<string, string | number>[] = [];
        
        while (stmt.step()) {
          queryResults.push(stmt.getAsObject());
        }
        stmt.free();

        results.push({
          id: i,
          ...audit,
          results: queryResults
        });
      } catch (error) {
        console.error(`Error in audit ${audit.name}:`, error);
        results.push({
          id: i,
          ...audit,
          results: []
        });
      }

      setProgress(Math.round(((i + 1) / auditQueries.length) * 100));
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    setAuditResults(results);
    setIsLoading(false);
  };

  const exportResultToCSV = (result: AuditResult) => {
    if (result.results.length === 0) return;

    const headers = Object.keys(result.results[0]);
    const csvContent = [
      headers.join(';'),
      ...result.results.map(row => 
        headers.map(header => {
          const value = row[header];
          return typeof value === 'string' && value.includes(';') ? `"${value}"` : value;
        }).join(';')
      )
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `audit_${result.id}_${result.name.replace(/[^a-z0-9]/gi, '_')}.csv`;
    link.click();
  };

  const getSeverityColor = (severity: 'high' | 'medium' | 'low') => {
    switch (severity) {
      case 'high': return 'bg-red-100 text-red-800 border-red-300';
      case 'medium': return 'bg-orange-100 text-orange-800 border-orange-300';
      case 'low': return 'bg-yellow-100 text-yellow-800 border-yellow-300';
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 p-8">
      <div className="max-w-7xl mx-auto">
        <header className="mb-8">
          <h1 className="text-4xl font-bold text-slate-900 mb-2">Outil d&apos;Audit Comptable FEC</h1>
          <p className="text-slate-600">Analyse automatisée de fichiers d&apos;écritures comptables</p>
        </header>

        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <h2 className="text-xl font-semibold mb-4 text-slate-800">1. Structure du fichier attendu</h2>
          <div className="bg-slate-50 p-4 rounded border border-slate-200 overflow-x-auto">
            <code className="text-sm text-slate-700">
              JournalCode;JournalLib;EcritureNum;EcritureDate;CompteNum;CompteLib;CompAuxNum;CompAuxLib;PieceRef;PieceDate;EcritureLib;Debit;Credit;EcritureLet;DateLet;ValidDate;Montantdevise;Idevise
            </code>
          </div>
          <div className="mt-3 text-sm text-slate-600">
            <p><strong>Format :</strong> CSV avec séparateur <code className="bg-slate-100 px-1 rounded">;</code></p>
            <p><strong>Dates :</strong> Format AAAAMMJJ (ex: 20231231)</p>
            <p><strong>Encodage :</strong> UTF-8 recommandé</p>
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <h2 className="text-xl font-semibold mb-4 text-slate-800">2. Charger le fichier FEC</h2>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt"
            onChange={handleFileChange}
            className="block w-full text-sm text-slate-500
              file:mr-4 file:py-2 file:px-4
              file:rounded-lg file:border-0
              file:text-sm file:font-semibold
              file:bg-blue-50 file:text-blue-700
              hover:file:bg-blue-100
              cursor-pointer"
          />
          {!sqlJs && (
            <p className="mt-2 text-sm text-amber-600">Chargement de SQL.js...</p>
          )}
        </div>

        {previewData.length > 0 && (
          <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
            <h2 className="text-xl font-semibold mb-4 text-slate-800">3. Aperçu (20 premières lignes)</h2>
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-100">
                  <tr>
                    {Object.keys(previewData[0]).map(key => (
                      <th key={key} className="px-2 py-2 text-left font-semibold text-slate-700 border-b border-slate-200">
                        {key}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewData.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {Object.values(row).map((value, vidx) => (
                        <td key={vidx} className="px-2 py-1 border-b border-slate-100 text-slate-600">
                          {value}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {database && (
          <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
            <h2 className="text-xl font-semibold mb-4 text-slate-800">4. Lancer l&apos;audit ({auditQueries.length} contrôles)</h2>
            <button
              onClick={runAudits}
              disabled={isLoading}
              className="bg-gradient-to-r from-blue-600 to-blue-700 text-white px-6 py-3 rounded-lg font-semibold
                hover:from-blue-700 hover:to-blue-800 disabled:from-slate-400 disabled:to-slate-500 
                disabled:cursor-not-allowed transition-all shadow-md hover:shadow-lg"
            >
              {isLoading ? 'Analyse en cours...' : 'Démarrer l&apos;audit complet'}
            </button>
            
            {isLoading && (
              <div className="mt-4">
                <div className="flex justify-between mb-2">
                  <span className="text-sm font-medium text-slate-700">Progression</span>
                  <span className="text-sm font-medium text-blue-700">{progress}%</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden">
                  <div 
                    className="bg-gradient-to-r from-blue-500 to-blue-600 h-3 rounded-full transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  ></div>
                </div>
                <p className="text-sm text-slate-600 mt-2">
                  Analyse des {auditQueries.length} requêtes de détection d&apos;erreurs et fraudes...
                </p>
              </div>
            )}
          </div>
        )}

        {auditResults.length > 0 && (
          <div className="bg-white rounded-lg shadow-lg p-6">
            <h2 className="text-xl font-semibold mb-4 text-slate-800">5. Résultats de l&apos;audit</h2>
            
            <div className="mb-6 grid grid-cols-3 gap-4">
              <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                <div className="text-2xl font-bold text-red-700">
                  {auditResults.filter(r => r.severity === 'high' && r.results.length > 0).length}
                </div>
                <div className="text-sm text-red-600">Alertes critiques</div>
              </div>
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
                <div className="text-2xl font-bold text-orange-700">
                  {auditResults.filter(r => r.severity === 'medium' && r.results.length > 0).length}
                </div>
                <div className="text-sm text-orange-600">Alertes moyennes</div>
              </div>
              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                <div className="text-2xl font-bold text-yellow-700">
                  {auditResults.filter(r => r.severity === 'low' && r.results.length > 0).length}
                </div>
                <div className="text-sm text-yellow-600">Alertes faibles</div>
              </div>
            </div>

            <div className="space-y-3">
              {auditResults.map(result => (
                <div 
                  key={result.id}
                  className={`border rounded-lg ${result.results.length > 0 ? getSeverityColor(result.severity) : 'bg-green-50 border-green-200'}`}
                >
                  <button
                    onClick={() => setExpandedResult(expandedResult === result.id ? null : result.id)}
                    className="w-full px-4 py-3 flex items-center justify-between hover:opacity-80 transition-opacity"
                  >
                    <div className="flex items-center gap-3">
                      <span className={`px-2 py-1 rounded text-xs font-semibold ${
                        result.results.length > 0 
                          ? result.severity === 'high' ? 'bg-red-600 text-white' :
                            result.severity === 'medium' ? 'bg-orange-600 text-white' :
                            'bg-yellow-600 text-white'
                          : 'bg-green-600 text-white'
                      }`}>
                        {result.severity.toUpperCase()}
                      </span>
                      <div className="text-left">
                        <div className="font-semibold">{result.name}</div>
                        <div className="text-sm opacity-90">{result.description}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`px-3 py-1 rounded-full text-sm font-bold ${
                        result.results.length > 0 ? 'bg-white bg-opacity-50' : 'bg-green-200 text-green-800'
                      }`}>
                        {result.results.length} {result.results.length > 0 ? 'anomalie(s)' : '✓'}
                      </span>
                      <svg 
                        className={`w-5 h-5 transition-transform ${expandedResult === result.id ? 'rotate-180' : ''}`}
                        fill="none" 
                        stroke="currentColor" 
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </button>
                  
                  {expandedResult === result.id && result.results.length > 0 && (
                    <div className="px-4 pb-4 border-t border-black border-opacity-10">
                      <div className="flex justify-between items-center mb-3 mt-3">
                        <h3 className="font-semibold">Détails ({result.results.length} ligne(s))</h3>
                        <button
                          onClick={() => exportResultToCSV(result)}
                          className="bg-white hover:bg-opacity-90 px-3 py-1 rounded text-sm font-medium
                            border border-current flex items-center gap-2 transition-all"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} 
                              d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                          </svg>
                          Exporter CSV
                        </button>
                      </div>
                      <div className="overflow-x-auto bg-white bg-opacity-50 rounded">
                        <table className="min-w-full text-xs">
                          <thead className="bg-black bg-opacity-10">
                            <tr>
                              {Object.keys(result.results[0]).map(key => (
                                <th key={key} className="px-2 py-2 text-left font-semibold border-b">
                                  {key}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {result.results.slice(0, 100).map((row, idx) => (
                              <tr key={idx} className="hover:bg-white hover:bg-opacity-30">
                                {Object.values(row).map((value, vidx) => (
                                  <td key={vidx} className="px-2 py-1 border-b border-black border-opacity-5">
                                    {typeof value === 'number' ? value.toFixed(2) : String(value)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {result.results.length > 100 && (
                          <div className="px-4 py-2 text-sm text-center bg-black bg-opacity-5">
                            ... et {result.results.length - 100} ligne(s) supplémentaire(s) (exportez pour voir tout)
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
