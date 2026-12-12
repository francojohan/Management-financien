import React, { useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { getTodayISO, sanitizeDate, sanitizeString } from '../lib/formatters';
import {
  ExpenseCategory,
  ExpenseDefinition,
  ExpenseEntry,
  ExpenseFrequency,
  FIELD_LIMITS,
  Frequency,
  FuelLog,
  FuelType,
  IncomeCategory,
  IncomeEntry,
  IncomeSource,
  Person,
  Property,
  PropertyType,
  SavingsProduct,
  SavingsProductType,
  SavingsReturn,
  SavingsReturnType,
  UserProfile,
  Vehicle,
} from '../types/finance';
import {
  FinanceContext,
  type AuthMode,
  type ExpenseDefinitionInput,
  type ExpenseEntryInput,
  type FinanceContextValue,
  type FuelLogInput,
  type IncomeEntryInput,
  type IncomeSourceInput,
  type PersonInput,
  type PropertyInput,
  type SavingsProductInput,
  type SavingsReturnInput,
  type VehicleInput,
} from './FinanceTypes';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export default function FirebaseFinanceProvider({
  children,
  setAuthMode,
}: {
  children: React.ReactNode;
  setAuthMode: (mode: AuthMode) => void;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [persons, setPersons] = useState<Person[]>([]);
  const [personsLoaded, setPersonsLoaded] = useState(false);
  const [properties, setProperties] = useState<Property[]>([]);
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [incomeEntries, setIncomeEntries] = useState<IncomeEntry[]>([]);
  const [savingsProducts, setSavingsProducts] = useState<SavingsProduct[]>([]);
  const [savingsReturns, setSavingsReturns] = useState<SavingsReturn[]>([]);
  const [expenseDefinitions, setExpenseDefinitions] = useState<ExpenseDefinition[]>([]);
  const [expenseEntries, setExpenseEntries] = useState<ExpenseEntry[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const seededPersonsForUidRef = React.useRef<string | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setPersons([]);
        setPersonsLoaded(false);
        seededPersonsForUidRef.current = null;
        setProperties([]);
        setIncomeSources([]);
        setIncomeEntries([]);
        setSavingsProducts([]);
        setSavingsReturns([]);
        setExpenseDefinitions([]);
        setExpenseEntries([]);
        setVehicles([]);
        setFuelLogs([]);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid) return;
    setDataLoading(true);

    const handleSubError = (err: unknown, path: string) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    };

    const userDocRef = doc(db, 'users', uid);
    const unsubProfile = onSnapshot(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setProfile({
            id: snap.id,
            ownerId: d.ownerId,
            initializedDefaults: Boolean(d.initializedDefaults),
            initializedPersons: Boolean(d.initializedPersons),
            currency: 'EUR',
          });
        } else {
          setProfile(null);
        }
        setDataLoading(false);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `users/${uid}`);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    const subscribeCol = <T,>(
      subName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      sortFn?: (a: T, b: T) => number,
      onFirstSnap?: () => void,
    ) => {
      const colPath = `users/${uid}/${subName}`;
      const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(500));
      return onSnapshot(
        q,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
          if (sortFn) list.sort(sortFn);
          setter(list);
          if (onFirstSnap) onFirstSnap();
        },
        (err) => handleSubError(err, colPath),
      );
    };

    const unsubs = [
      unsubProfile,
      subscribeCol<Person>(
        'persons',
        setPersons,
        (a, b) => a.name.localeCompare(b.name),
        () => setPersonsLoaded(true),
      ),
      subscribeCol<Property>('properties', setProperties, (a, b) => a.name.localeCompare(b.name)),
      subscribeCol<IncomeSource>('incomeSources', setIncomeSources, (a, b) =>
        a.name.localeCompare(b.name),
      ),
      subscribeCol<IncomeEntry>('incomeEntries', setIncomeEntries, (a, b) =>
        b.date.localeCompare(a.date),
      ),
      subscribeCol<SavingsProduct>('savingsProducts', setSavingsProducts, (a, b) =>
        a.name.localeCompare(b.name),
      ),
      subscribeCol<SavingsReturn>('savingsReturns', setSavingsReturns, (a, b) =>
        b.date.localeCompare(a.date),
      ),
      subscribeCol<ExpenseDefinition>('expenseDefinitions', setExpenseDefinitions, (a, b) =>
        a.name.localeCompare(b.name),
      ),
      subscribeCol<ExpenseEntry>('expenseEntries', setExpenseEntries, (a, b) =>
        b.date.localeCompare(a.date),
      ),
      subscribeCol<Vehicle>('vehicles', setVehicles, (a, b) => a.name.localeCompare(b.name)),
      subscribeCol<FuelLog>('fuelLogs', setFuelLogs, (a, b) =>
        b.date.localeCompare(a.date) || b.odometer - a.odometer,
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid]);

  // Auto-seed default household members (Sylvia, Johan, Jasper) once for existing workspaces
  useEffect(() => {
    if (!uid || !profile || !personsLoaded) return;
    if (profile.initializedPersons || persons.length > 0) return;
    if (seededPersonsForUidRef.current === uid) return;
    seededPersonsForUidRef.current = uid;

    const batch = writeBatch(db);
    const nowTs = serverTimestamp();
    const defaults = [
      { id: 'pers_sylvia', name: 'Sylvia', role: 'Gezinslid' },
      { id: 'pers_johan', name: 'Johan', role: 'Gezinslid' },
      { id: 'pers_jasper', name: 'Jasper', role: 'Gezinslid' },
    ];
    for (const p of defaults) {
      batch.set(doc(db, `users/${uid}/persons`, p.id), {
        ownerId: uid,
        name: p.name,
        role: p.role,
        notes: '',
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }
    batch.update(doc(db, 'users', uid), {
      initializedPersons: true,
      updatedAt: nowTs,
    });
    batch.commit().catch((err) => {
      try {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/persons`);
      } catch (wrapped) {
        setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    });
  }, [uid, profile, personsLoaded, persons.length]);

  const requireUid = (): string => {
    if (!uid) throw new Error('Niet aangemeld.');
    return uid;
  };

  const ensureUserProfile = async (currentUid: string) => {
    if (profile) return;
    const path = `users/${currentUid}`;
    try {
      const ref = doc(db, 'users', currentUid);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          ownerId: currentUid,
          initializedDefaults: true,
          currency: 'EUR',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const signInWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const initializeWorkspace = async (
    mode: 'three_properties' | 'with_templates' | 'empty',
  ) => {
    const currentUid = requireUid();
    if (profile?.initializedDefaults) return;

    const batch = writeBatch(db);
    const nowTs = serverTimestamp();
    const today = getTodayISO();

    batch.set(doc(db, 'users', currentUid), {
      ownerId: currentUid,
      initializedDefaults: true,
      initializedPersons: true,
      currency: 'EUR',
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    // Always seed the 3 household members
    const defaultMembers = [
      { id: 'pers_sylvia', name: 'Sylvia', role: 'Gezinslid' },
      { id: 'pers_johan', name: 'Johan', role: 'Gezinslid' },
      { id: 'pers_jasper', name: 'Jasper', role: 'Gezinslid' },
    ];
    for (const member of defaultMembers) {
      batch.set(doc(db, `users/${currentUid}/persons`, member.id), {
        ownerId: currentUid,
        name: member.name,
        role: member.role,
        notes: '',
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    if (mode === 'three_properties' || mode === 'with_templates') {
      batch.set(doc(db, `users/${currentUid}/properties`, 'woning_hoofd'), {
        ownerId: currentUid,
        name: 'Hoofdwoning',
        propertyType: 'hoofdwoning',
        address: 'Eigen woonadres',
        estimatedValue: 385000,
        financialRegime: 'Eigen bewoning · Hypothecaire lening en fiscaal voordeel eigen woning',
        monthlyMortgage: 1150,
        notes: 'Gezinswoning waar we zelf wonen.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/properties`, 'woning_verhuur'), {
        ownerId: currentUid,
        name: 'Verhuurde woning',
        propertyType: 'verhuurd',
        address: 'Opbrengsteigendom',
        estimatedValue: 265000,
        financialRegime: 'Verhuurd op lange termijn · Maandelijkse huur met jaarlijkse indexatie',
        monthlyMortgage: 720,
        notes: 'Woning verhuurd aan particuliere huurder.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/properties`, 'woning_tweede'), {
        ownerId: currentUid,
        name: 'Tweede verblijf',
        propertyType: 'tweede_verblijf',
        address: 'Tweede verblijf',
        estimatedValue: 210000,
        financialRegime: 'Tweede verblijf · Gemeentelijke tweedeverblijfstaks en eigen gebruik',
        monthlyMortgage: 0,
        notes: 'Tweede verblijf voor eigen gebruik en eventuele seizoensverhuur.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    if (mode === 'with_templates') {
      batch.set(doc(db, `users/${currentUid}/incomeSources`, 'src_huur_verhuur'), {
        ownerId: currentUid,
        propertyId: 'woning_verhuur',
        personId: '',
        name: 'Maandelijkse huur',
        category: 'huur',
        defaultAmount: 980,
        frequency: 'maandelijks',
        active: true,
        notes: 'Standaard maandhuur opbrengsteigendom.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/incomeSources`, 'src_zonnepanelen_hoofd'), {
        ownerId: currentUid,
        propertyId: 'woning_hoofd',
        personId: '',
        name: 'Teruglevering zonnepanelen',
        category: 'energie',
        defaultAmount: 65,
        frequency: 'maandelijks',
        active: true,
        notes: 'Injectievergoeding / groenestroomcertificaten.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/savingsProducts`, 'spaar_boekje_1'), {
        ownerId: currentUid,
        name: 'Gereglementeerd Spaarboekje',
        institution: 'Huisbank',
        productType: 'spaarboekje',
        initialBalance: 25000,
        currentBalance: 25000,
        startDate: today,
        notes: 'Noodbuffer met basisrente en getrouwheidspremie.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/savingsProducts`, 'spaar_pensioen_1'), {
        ownerId: currentUid,
        name: 'Pensioensparen',
        institution: 'Huisbank',
        productType: 'pensioensparen',
        initialBalance: 12000,
        currentBalance: 12000,
        startDate: today,
        notes: 'Fiscaal pensioenspaarfonds.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/vehicles`, 'auto_gezinswagen'), {
        ownerId: currentUid,
        name: 'Gezinswagen',
        licensePlate: '1-ABC-123',
        fuelType: 'benzine',
        initialOdometer: 42000,
        purchaseYear: 2022,
        notes: 'Pas merk, nummerplaat en kilometerstand aan.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });

      batch.set(doc(db, `users/${currentUid}/expenseDefinitions`, 'exp_gas_elektriciteit'), {
        ownerId: currentUid,
        name: 'Gas & Elektriciteit voorschot',
        category: 'elektriciteit',
        defaultAmount: 195,
        frequency: 'maandelijks',
        propertyId: 'woning_hoofd',
        vehicleId: '',
        active: true,
        notes: 'Maandelijks energievoorschot hoofdwoning.',
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    try {
      await batch.commit();
      showToast(
        mode === 'empty'
          ? 'Lege werkruimte aangemaakt.'
          : 'De 3 woningen zijn succesvol ingesteld.',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${currentUid}`);
    }
  };

  // --- PERSONS (HOUSEHOLD MEMBERS) ---
  const addPerson = async (input: PersonInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('pers');
    const path = `users/${currentUid}/persons/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        name: sanitizeString(input.name, FIELD_LIMITS.personName),
        role: sanitizeString(input.role, FIELD_LIMITS.personRole),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Persoon toegevoegd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updatePerson = async (id: string, input: PersonInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/persons/${id}`;
    try {
      await updateDoc(doc(db, path), {
        name: sanitizeString(input.name, FIELD_LIMITS.personName),
        role: sanitizeString(input.role, FIELD_LIMITS.personRole),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Persoon bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deletePerson = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/persons/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Persoon verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- PROPERTIES ---
  const addProperty = async (input: PropertyInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('prop');
    const path = `users/${currentUid}/properties/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        propertyType: input.propertyType,
        address: sanitizeString(input.address, FIELD_LIMITS.address),
        estimatedValue: Math.max(0, Number(input.estimatedValue) || 0),
        financialRegime: sanitizeString(input.financialRegime, FIELD_LIMITS.financialRegime),
        monthlyMortgage: Math.max(0, Number(input.monthlyMortgage) || 0),
        notes: sanitizeString(input.notes, FIELD_LIMITS.propertyNotes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Vastgoed toegevoegd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateProperty = async (id: string, input: PropertyInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/properties/${id}`;
    try {
      await updateDoc(doc(db, path), {
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        propertyType: input.propertyType,
        address: sanitizeString(input.address, FIELD_LIMITS.address),
        estimatedValue: Math.max(0, Number(input.estimatedValue) || 0),
        financialRegime: sanitizeString(input.financialRegime, FIELD_LIMITS.financialRegime),
        monthlyMortgage: Math.max(0, Number(input.monthlyMortgage) || 0),
        notes: sanitizeString(input.notes, FIELD_LIMITS.propertyNotes),
        updatedAt: serverTimestamp(),
      });
      showToast('Vastgoed bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteProperty = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/properties/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Vastgoed verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- INCOME SOURCES & ENTRIES ---
  const addIncomeSource = async (input: IncomeSourceInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('src');
    const path = `users/${currentUid}/incomeSources/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        propertyId: input.propertyId || '',
        personId: input.personId || '',
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        defaultAmount: Math.min(
          10000000,
          Math.max(-10000000, Math.round((Number(input.defaultAmount) || 0) * 100) / 100),
        ),
        frequency: input.frequency,
        active: Boolean(input.active),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Inkomstenbron opgeslagen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateIncomeSource = async (id: string, input: IncomeSourceInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/incomeSources/${id}`;
    try {
      await updateDoc(doc(db, path), {
        propertyId: input.propertyId || '',
        personId: input.personId || '',
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        defaultAmount: Math.min(
          10000000,
          Math.max(-10000000, Math.round((Number(input.defaultAmount) || 0) * 100) / 100),
        ),
        frequency: input.frequency,
        active: Boolean(input.active),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Inkomstenbron bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteIncomeSource = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/incomeSources/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Inkomstenbron verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const addIncomeEntry = async (input: IncomeEntryInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const amount = Math.min(
      10000000,
      Math.max(-10000000, Math.round((Number(input.amount) || 0) * 100) / 100),
    );
    if (amount === 0) return;
    const id = makeId('inc');
    const path = `users/${currentUid}/incomeEntries/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        propertyId: input.propertyId || '',
        personId: input.personId || '',
        category: input.category || (input.propertyId ? 'huur' : 'diverse'),
        sourceId: input.sourceId || '',
        sourceName: sanitizeString(input.sourceName, FIELD_LIMITS.name),
        amount,
        date: sanitizeDate(input.date),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(amount < 0 ? 'Negatieve inkomst / correctie geboekt.' : 'Inkomst geboekt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateIncomeEntry = async (id: string, input: IncomeEntryInput) => {
    const currentUid = requireUid();
    const amount = Math.min(
      10000000,
      Math.max(-10000000, Math.round((Number(input.amount) || 0) * 100) / 100),
    );
    if (amount === 0) return;
    const path = `users/${currentUid}/incomeEntries/${id}`;
    try {
      await updateDoc(doc(db, path), {
        propertyId: input.propertyId || '',
        personId: input.personId || '',
        category: input.category || (input.propertyId ? 'huur' : 'diverse'),
        sourceId: input.sourceId || '',
        sourceName: sanitizeString(input.sourceName, FIELD_LIMITS.name),
        amount,
        date: sanitizeDate(input.date),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Inkomst bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const bookMultipleIncomeEntries = async (entries: IncomeEntryInput[]) => {
    const currentUid = requireUid();
    const validEntries = entries
      .map((item) => ({
        item,
        amount: Math.min(
          10000000,
          Math.max(-10000000, Math.round((Number(item.amount) || 0) * 100) / 100),
        ),
      }))
      .filter(({ amount }) => amount !== 0);
    if (validEntries.length === 0) return;
    await ensureUserProfile(currentUid);
    const batch = writeBatch(db);
    const nowTs = serverTimestamp();
    const basePath = `users/${currentUid}/incomeEntries`;
    for (const { item, amount } of validEntries) {
      const id = makeId('inc');
      batch.set(doc(db, basePath, id), {
        ownerId: currentUid,
        propertyId: item.propertyId || '',
        personId: item.personId || '',
        category: item.category || (item.propertyId ? 'huur' : 'diverse'),
        sourceId: item.sourceId || '',
        sourceName: sanitizeString(item.sourceName, FIELD_LIMITS.name),
        amount,
        date: sanitizeDate(item.date),
        notes: sanitizeString(item.notes, FIELD_LIMITS.notes),
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }
    try {
      await batch.commit();
      showToast(`${validEntries.length} periodieke inkomsten geboekt.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, basePath);
    }
  };

  const deleteIncomeEntry = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/incomeEntries/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Inkomst verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- SAVINGS PRODUCTS & RETURNS ---
  const VALID_ASSET_CLASSES = new Set([
    'etf',
    'etc',
    'aandeel',
    'obligatie',
    'fonds',
    'cash',
    'crypto',
  ]);

  const sanitizeInvestmentFields = (input: {
    productType?: unknown;
    ticker?: unknown;
    shares?: unknown;
    lastPrice?: unknown;
    priceCurrency?: unknown;
    lastPriceUpdatedAt?: unknown;
    isin?: unknown;
    costBasis?: unknown;
    expectedReturnPct?: unknown;
    volatilityPct?: unknown;
    dividendYieldPct?: unknown;
    terPct?: unknown;
    assetClass?: unknown;
  }) => {
    if (input.productType !== 'belegging') {
      return {
        ticker: '',
        shares: 0,
        lastPrice: 0,
        priceCurrency: '',
        lastPriceUpdatedAt: '',
        isin: '',
        costBasis: 0,
        expectedReturnPct: 0,
        volatilityPct: 0,
        dividendYieldPct: 0,
        terPct: 0,
        assetClass: '',
      };
    }
    const rawTicker = typeof input.ticker === 'string' ? input.ticker.trim().toUpperCase().slice(0, FIELD_LIMITS.ticker) : '';
    const ticker = /^[A-Za-z0-9.^=-]{1,20}$/.test(rawTicker) ? rawTicker : '';
    const rawShares = Number(input.shares);
    const shares = Number.isFinite(rawShares) && rawShares > 0
      ? Math.min(100000000, Math.round(rawShares * 1_000_000) / 1_000_000)
      : 0;
    const rawLastPrice = Number(input.lastPrice);
    const lastPrice = Number.isFinite(rawLastPrice) && rawLastPrice > 0
      ? Math.min(100000000, Math.round(rawLastPrice * 10_000) / 10_000)
      : 0;
    const priceCurrency =
      typeof input.priceCurrency === 'string'
        ? sanitizeString(input.priceCurrency.toUpperCase(), 10)
        : '';
    const lastPriceUpdatedAt =
      typeof input.lastPriceUpdatedAt === 'string'
        ? sanitizeString(input.lastPriceUpdatedAt, 40)
        : '';
    const rawIsin = typeof input.isin === 'string' ? input.isin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, FIELD_LIMITS.isin) : '';
    const isin = /^[A-Z]{2}[A-Z0-9]{10}$/.test(rawIsin) ? rawIsin : '';
    const rawCostBasis = Number(input.costBasis);
    const costBasis = Number.isFinite(rawCostBasis) && rawCostBasis >= 0
      ? Math.min(100000000, Math.round(rawCostBasis * 100) / 100)
      : 0;
    const rawExpRet = Number(input.expectedReturnPct);
    const expectedReturnPct = Number.isFinite(rawExpRet)
      ? Math.max(-50, Math.min(100, Math.round(rawExpRet * 100) / 100))
      : 0;
    const rawVol = Number(input.volatilityPct);
    const volatilityPct = Number.isFinite(rawVol) && rawVol >= 0
      ? Math.min(150, Math.round(rawVol * 100) / 100)
      : 0;
    const rawDiv = Number(input.dividendYieldPct);
    const dividendYieldPct = Number.isFinite(rawDiv) && rawDiv >= 0
      ? Math.min(50, Math.round(rawDiv * 100) / 100)
      : 0;
    const rawTer = Number(input.terPct);
    const terPct = Number.isFinite(rawTer) && rawTer >= 0
      ? Math.min(20, Math.round(rawTer * 1000) / 1000)
      : 0;
    const rawAssetClass = typeof input.assetClass === 'string' ? input.assetClass.trim().toLowerCase() : '';
    const assetClass = VALID_ASSET_CLASSES.has(rawAssetClass) ? rawAssetClass : '';

    return {
      ticker,
      shares,
      lastPrice,
      priceCurrency,
      lastPriceUpdatedAt,
      isin,
      costBasis,
      expectedReturnPct,
      volatilityPct,
      dividendYieldPct,
      terPct,
      assetClass,
    };
  };

  const addSavingsProduct = async (input: SavingsProductInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('sav');
    const path = `users/${currentUid}/savingsProducts/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        institution: sanitizeString(input.institution, FIELD_LIMITS.institution),
        productType: input.productType,
        initialBalance: Math.max(0, Number(input.initialBalance) || 0),
        currentBalance: Math.max(0, Number(input.currentBalance) || 0),
        startDate: sanitizeDate(input.startDate),
        notes: sanitizeString(input.notes, FIELD_LIMITS.savingsNotes),
        ...sanitizeInvestmentFields(input),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Spaarproduct toegevoegd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateSavingsProduct = async (id: string, input: SavingsProductInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/savingsProducts/${id}`;
    try {
      await updateDoc(doc(db, path), {
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        institution: sanitizeString(input.institution, FIELD_LIMITS.institution),
        productType: input.productType,
        initialBalance: Math.max(0, Number(input.initialBalance) || 0),
        currentBalance: Math.max(0, Number(input.currentBalance) || 0),
        startDate: sanitizeDate(input.startDate),
        notes: sanitizeString(input.notes, FIELD_LIMITS.savingsNotes),
        ...sanitizeInvestmentFields(input),
        updatedAt: serverTimestamp(),
      });
      showToast('Spaarproduct bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteSavingsProduct = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/savingsProducts/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Spaarproduct verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const addSavingsReturn = async (input: SavingsReturnInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('ret');
    const retPath = `users/${currentUid}/savingsReturns/${id}`;
    const prodPath = `users/${currentUid}/savingsProducts/${input.productId}`;
    const batch = writeBatch(db);
    const nowTs = serverTimestamp();

    batch.set(doc(db, retPath), {
      ownerId: currentUid,
      productId: input.productId,
      entryType: input.entryType,
      year: Math.min(2100, Math.max(2000, Math.round(Number(input.year) || 2026))),
      quarter:
        input.entryType === 'kwartaalrendement'
          ? Math.min(4, Math.max(1, Math.round(Number(input.quarter) || 1)))
          : 0,
      date: sanitizeDate(input.date),
      amount: Number(input.amount) || 0,
      balanceAfter: Math.max(0, Number(input.balanceAfter) || 0),
      notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    if (input.updateProductBalance !== false) {
      batch.update(doc(db, prodPath), {
        currentBalance: Math.max(0, Number(input.balanceAfter) || 0),
        updatedAt: nowTs,
      });
    }

    try {
      await batch.commit();
      showToast('Rendement / mutatie opgeslagen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, retPath);
    }
  };

  const updateSavingsReturn = async (id: string, input: SavingsReturnInput) => {
    const currentUid = requireUid();
    const retPath = `users/${currentUid}/savingsReturns/${id}`;
    const prodPath = `users/${currentUid}/savingsProducts/${input.productId}`;
    const batch = writeBatch(db);
    const nowTs = serverTimestamp();

    batch.update(doc(db, retPath), {
      productId: input.productId,
      entryType: input.entryType,
      year: Math.min(2100, Math.max(2000, Math.round(Number(input.year) || 2026))),
      quarter:
        input.entryType === 'kwartaalrendement'
          ? Math.min(4, Math.max(1, Math.round(Number(input.quarter) || 1)))
          : 0,
      date: sanitizeDate(input.date),
      amount: Math.round((Number(input.amount) || 0) * 100) / 100,
      balanceAfter: Math.max(0, Math.round((Number(input.balanceAfter) || 0) * 100) / 100),
      notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
      updatedAt: nowTs,
    });

    if (input.updateProductBalance === true) {
      batch.update(doc(db, prodPath), {
        currentBalance: Math.max(0, Math.round((Number(input.balanceAfter) || 0) * 100) / 100),
        updatedAt: nowTs,
      });
    }

    try {
      await batch.commit();
      showToast('Rendementsboeking bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, retPath);
    }
  };

  const deleteSavingsReturn = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/savingsReturns/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Rendementsboeking verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- EXPENSE DEFINITIONS & ENTRIES ---
  const addExpenseDefinition = async (input: ExpenseDefinitionInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('edef');
    const path = `users/${currentUid}/expenseDefinitions/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        defaultAmount: Math.round((Number(input.defaultAmount) || 0) * 100) / 100,
        frequency: input.frequency,
        propertyId: input.propertyId || '',
        vehicleId: input.vehicleId || '',
        active: Boolean(input.active),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Vaste uitgave-sjabloon opgeslagen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateExpenseDefinition = async (id: string, input: ExpenseDefinitionInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/expenseDefinitions/${id}`;
    try {
      await updateDoc(doc(db, path), {
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        defaultAmount: Math.round((Number(input.defaultAmount) || 0) * 100) / 100,
        frequency: input.frequency,
        propertyId: input.propertyId || '',
        vehicleId: input.vehicleId || '',
        active: Boolean(input.active),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Sjabloon bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteExpenseDefinition = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/expenseDefinitions/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Sjabloon verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const addExpenseEntry = async (input: ExpenseEntryInput) => {
    const currentUid = requireUid();
    const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
    if (amount === 0) return;
    await ensureUserProfile(currentUid);
    const id = makeId('exp');
    const path = `users/${currentUid}/expenseEntries/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        definitionId: input.definitionId || '',
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        amount,
        date: sanitizeDate(input.date),
        propertyId: input.propertyId || '',
        vehicleId: input.vehicleId || '',
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(amount < 0 ? 'Teruggave / creditnota geboekt.' : 'Uitgave geboekt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateExpenseEntry = async (id: string, input: ExpenseEntryInput) => {
    const currentUid = requireUid();
    const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
    if (amount === 0) return;
    const path = `users/${currentUid}/expenseEntries/${id}`;
    try {
      await updateDoc(doc(db, path), {
        definitionId: input.definitionId || '',
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        category: input.category,
        amount,
        date: sanitizeDate(input.date),
        propertyId: input.propertyId || '',
        vehicleId: input.vehicleId || '',
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Uitgave bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteExpenseEntry = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/expenseEntries/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Uitgave verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- VEHICLES & FUEL LOGS ---
  const addVehicle = async (input: VehicleInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('veh');
    const path = `users/${currentUid}/vehicles/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        licensePlate: sanitizeString(input.licensePlate, FIELD_LIMITS.licensePlate),
        fuelType: input.fuelType,
        initialOdometer: Math.max(0, Math.round(Number(input.initialOdometer) || 0)),
        purchaseYear: Math.min(2100, Math.max(1950, Math.round(Number(input.purchaseYear) || 2024))),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Voertuig toegevoegd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateVehicle = async (id: string, input: VehicleInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/vehicles/${id}`;
    try {
      await updateDoc(doc(db, path), {
        name: sanitizeString(input.name, FIELD_LIMITS.name),
        licensePlate: sanitizeString(input.licensePlate, FIELD_LIMITS.licensePlate),
        fuelType: input.fuelType,
        initialOdometer: Math.max(0, Math.round(Number(input.initialOdometer) || 0)),
        purchaseYear: Math.min(2100, Math.max(1950, Math.round(Number(input.purchaseYear) || 2024))),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Voertuig bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteVehicle = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/vehicles/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Voertuig verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const addFuelLog = async (input: FuelLogInput) => {
    const currentUid = requireUid();
    await ensureUserProfile(currentUid);
    const id = makeId('fuel');
    const path = `users/${currentUid}/fuelLogs/${id}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: currentUid,
        vehicleId: input.vehicleId,
        date: sanitizeDate(input.date),
        odometer: Math.max(0, Math.round(Number(input.odometer) || 0)),
        amount: Math.max(0.01, Number(input.amount) || 0),
        liters: Math.max(0, Number(input.liters) || 0),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Tankbeurt opgeslagen.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const updateFuelLog = async (id: string, input: FuelLogInput) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/fuelLogs/${id}`;
    try {
      await updateDoc(doc(db, path), {
        vehicleId: input.vehicleId,
        date: sanitizeDate(input.date),
        odometer: Math.max(0, Math.round(Number(input.odometer) || 0)),
        amount: Math.max(0.01, Math.round((Number(input.amount) || 0) * 100) / 100),
        liters: Math.max(0, Math.round((Number(input.liters) || 0) * 100) / 100),
        notes: sanitizeString(input.notes, FIELD_LIMITS.notes),
        updatedAt: serverTimestamp(),
      });
      showToast('Tankbeurt bijgewerkt.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteFuelLog = async (id: string) => {
    const currentUid = requireUid();
    const path = `users/${currentUid}/fuelLogs/${id}`;
    try {
      await deleteDoc(doc(db, path));
      showToast('Tankbeurt verwijderd.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // --- BULK HISTORICAL IMPORTS (CHUNKED AT 200 DOCS PER FIRESTORE BATCH) ---
  const commitChunks = async <T,>(
    items: T[],
    basePath: string,
    buildDoc: (item: T, nowTs: ReturnType<typeof serverTimestamp>) => {
      id: string;
      data: Record<string, unknown>;
    },
    successLabel: string,
  ) => {
    const currentUid = requireUid();
    if (items.length === 0) return;
    await ensureUserProfile(currentUid);

    const CHUNK_SIZE = 200;
    try {
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        const nowTs = serverTimestamp();
        for (const item of chunk) {
          const { id, data } = buildDoc(item, nowTs);
          batch.set(doc(db, basePath, id), data);
        }
        await batch.commit();
      }
      showToast(`${items.length} ${successLabel} geïmporteerd.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, basePath);
    }
  };

  const importIncomeEntries = async (entries: IncomeEntryInput[]) => {
    const currentUid = requireUid();
    const valid = entries.filter((item) => {
      const amt = Math.round((Number(item.amount) || 0) * 100) / 100;
      return Number.isFinite(amt) && amt !== 0;
    });
    await commitChunks(
      valid,
      `users/${currentUid}/incomeEntries`,
      (item, nowTs) => ({
        id: makeId('inc'),
        data: {
          ownerId: currentUid,
          propertyId: item.propertyId || '',
          personId: item.personId || '',
          category: item.category || (item.propertyId ? 'huur' : 'diverse'),
          sourceId: item.sourceId || '',
          sourceName: sanitizeString(item.sourceName, FIELD_LIMITS.name),
          amount: Math.min(
            10000000,
            Math.max(-10000000, Math.round((Number(item.amount) || 0) * 100) / 100),
          ),
          date: sanitizeDate(item.date),
          notes: sanitizeString(item.notes, FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      }),
      'inkomsten',
    );
  };

  const importSavingsReturns = async (entries: SavingsReturnInput[], updateBalances: boolean) => {
    const currentUid = requireUid();
    await commitChunks(
      entries,
      `users/${currentUid}/savingsReturns`,
      (item, nowTs) => ({
        id: makeId('ret'),
        data: {
          ownerId: currentUid,
          productId: item.productId,
          entryType: item.entryType,
          year: Math.min(2100, Math.max(2000, Math.round(Number(item.year) || 2026))),
          quarter:
            item.entryType === 'kwartaalrendement'
              ? Math.min(4, Math.max(1, Math.round(Number(item.quarter) || 1)))
              : 0,
          date: sanitizeDate(item.date),
          amount: Number(item.amount) || 0,
          balanceAfter: Math.max(0, Number(item.balanceAfter) || 0),
          notes: sanitizeString(item.notes, FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      }),
      'spaarboekingen',
    );

    if (updateBalances && entries.length > 0) {
      // Find latest chronological balanceAfter per productId
      const latestByProduct = new Map<string, SavingsReturnInput>();
      for (const item of entries) {
        const prev = latestByProduct.get(item.productId);
        if (!prev || item.date >= prev.date) {
          latestByProduct.set(item.productId, item);
        }
      }
      const batch = writeBatch(db);
      const nowTs = serverTimestamp();
      for (const [productId, latest] of latestByProduct.entries()) {
        batch.update(doc(db, `users/${currentUid}/savingsProducts`, productId), {
          currentBalance: Math.max(0, Number(latest.balanceAfter) || 0),
          updatedAt: nowTs,
        });
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${currentUid}/savingsProducts`);
      }
    }
  };

  const importExpenseEntries = async (entries: ExpenseEntryInput[]) => {
    const currentUid = requireUid();
    const valid = entries.filter((e) => Number.isFinite(Number(e.amount)) && Number(e.amount) !== 0);
    await commitChunks(
      valid,
      `users/${currentUid}/expenseEntries`,
      (item, nowTs) => ({
        id: makeId('exp'),
        data: {
          ownerId: currentUid,
          definitionId: item.definitionId || '',
          name: sanitizeString(item.name, FIELD_LIMITS.name),
          category: item.category,
          amount: Math.round((Number(item.amount) || 0) * 100) / 100,
          date: sanitizeDate(item.date),
          propertyId: item.propertyId || '',
          vehicleId: item.vehicleId || '',
          notes: sanitizeString(item.notes, FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      }),
      'vaste uitgaven',
    );
  };

  const importFuelLogs = async (entries: FuelLogInput[]) => {
    const currentUid = requireUid();
    await commitChunks(
      entries,
      `users/${currentUid}/fuelLogs`,
      (item, nowTs) => ({
        id: makeId('fuel'),
        data: {
          ownerId: currentUid,
          vehicleId: item.vehicleId,
          date: sanitizeDate(item.date),
          odometer: Math.max(0, Math.round(Number(item.odometer) || 0)),
          amount: Math.max(0.01, Number(item.amount) || 0),
          liters: Math.max(0, Number(item.liters) || 0),
          notes: sanitizeString(item.notes, FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      }),
      'tankbeurten',
    );
  };

  const loginWithPassword = async () => {
    throw new Error('Wachtwoord-aanmelding is beschikbaar onder Lokale Accounts.');
  };

  const registerAccount = async () => {
    throw new Error('Lokale accountregistratie is beschikbaar onder Lokale Accounts.');
  };

  const changePassword = async () => {
    throw new Error('Wachtwoord wijzigen is alleen beschikbaar voor lokale accounts.');
  };

  const restoreBackupFromJSON = async (
    backup: unknown,
    _mode: 'replace' | 'merge' = 'merge',
  ): Promise<number> => {
    const currentUid = requireUid();
    const rawObj = backup as { data?: Record<string, unknown[]> } | Record<string, unknown[]>;
    const payload =
      rawObj && typeof rawObj === 'object' && 'data' in rawObj && rawObj.data
        ? (rawObj.data as Record<string, unknown[]>)
        : (rawObj as Record<string, unknown[]>);
    if (!payload || typeof payload !== 'object') {
      throw new Error('Ongeldig JSON back-upbestand.');
    }

    let total = 0;
    const nowTs = serverTimestamp();

    const writeCollection = async (
      colName: string,
      items: unknown[] | undefined,
      mapItem: (item: Record<string, unknown>) => { id: string; data: Record<string, unknown> } | null,
    ) => {
      if (!Array.isArray(items) || items.length === 0) return;
      const mapped = items
        .map((it) => (it && typeof it === 'object' ? mapItem(it as Record<string, unknown>) : null))
        .filter((x): x is { id: string; data: Record<string, unknown> } => x !== null);
      for (let i = 0; i < mapped.length; i += 350) {
        const chunk = mapped.slice(i, i + 350);
        const batch = writeBatch(db);
        chunk.forEach(({ id, data }) => {
          batch.set(doc(db, `users/${currentUid}/${colName}`, id), data);
        });
        await batch.commit();
        total += chunk.length;
      }
    };

    await writeCollection('persons', payload.persons, (p) => {
      const name = sanitizeString(String(p.name || ''), FIELD_LIMITS.personName);
      if (!name) return null;
      return {
        id: typeof p.id === 'string' && p.id ? p.id : makeId('pers'),
        data: {
          ownerId: currentUid,
          name,
          role: sanitizeString(String(p.role || ''), FIELD_LIMITS.personRole),
          notes: sanitizeString(String(p.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('properties', payload.properties, (p) => {
      const name = sanitizeString(String(p.name || ''), FIELD_LIMITS.name);
      if (!name) return null;
      return {
        id: typeof p.id === 'string' && p.id ? p.id : makeId('prop'),
        data: {
          ownerId: currentUid,
          name,
          propertyType: (p.propertyType as PropertyType) || 'overig',
          address: sanitizeString(String(p.address || ''), FIELD_LIMITS.address),
          estimatedValue: Math.max(0, Number(p.estimatedValue) || 0),
          financialRegime: sanitizeString(String(p.financialRegime || ''), FIELD_LIMITS.financialRegime),
          monthlyMortgage: Math.max(0, Number(p.monthlyMortgage) || 0),
          notes: sanitizeString(String(p.notes || ''), FIELD_LIMITS.propertyNotes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('savingsProducts', payload.savingsProducts, (p) => {
      const name = sanitizeString(String(p.name || ''), FIELD_LIMITS.name);
      if (!name) return null;
      const productType = (p.productType as SavingsProductType) || 'spaarboekje';
      return {
        id: typeof p.id === 'string' && p.id ? p.id : makeId('sav'),
        data: {
          ownerId: currentUid,
          name,
          institution: sanitizeString(String(p.institution || ''), FIELD_LIMITS.institution),
          productType,
          initialBalance: Math.max(0, Number(p.initialBalance) || 0),
          currentBalance: Math.max(0, Number(p.currentBalance) || 0),
          startDate: sanitizeDate(String(p.startDate || getTodayISO())),
          notes: sanitizeString(String(p.notes || ''), FIELD_LIMITS.savingsNotes),
          ...sanitizeInvestmentFields({
            productType,
            ticker: p.ticker,
            shares: p.shares,
            lastPrice: p.lastPrice,
            priceCurrency: p.priceCurrency,
            lastPriceUpdatedAt: p.lastPriceUpdatedAt,
            isin: p.isin,
            costBasis: p.costBasis,
            expectedReturnPct: p.expectedReturnPct,
            volatilityPct: p.volatilityPct,
            dividendYieldPct: p.dividendYieldPct,
            terPct: p.terPct,
            assetClass: p.assetClass,
          }),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('vehicles', payload.vehicles, (v) => {
      const name = sanitizeString(String(v.name || ''), FIELD_LIMITS.name);
      if (!name) return null;
      return {
        id: typeof v.id === 'string' && v.id ? v.id : makeId('veh'),
        data: {
          ownerId: currentUid,
          name,
          licensePlate: sanitizeString(String(v.licensePlate || ''), FIELD_LIMITS.licensePlate),
          fuelType: (v.fuelType as FuelType) || 'benzine',
          initialOdometer: Math.max(0, Math.round(Number(v.initialOdometer) || 0)),
          purchaseYear: Math.min(2100, Math.max(1950, Math.round(Number(v.purchaseYear) || new Date().getFullYear()))),
          notes: sanitizeString(String(v.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('incomeSources', payload.incomeSources, (s) => {
      const name = sanitizeString(String(s.name || ''), FIELD_LIMITS.name);
      if (!name) return null;
      return {
        id: typeof s.id === 'string' && s.id ? s.id : makeId('src'),
        data: {
          ownerId: currentUid,
          propertyId: typeof s.propertyId === 'string' ? s.propertyId : '',
          personId: typeof s.personId === 'string' ? s.personId : '',
          name,
          category: (s.category as IncomeCategory) || 'diverse',
          defaultAmount: Math.min(
            10000000,
            Math.max(-10000000, Math.round((Number(s.defaultAmount) || 0) * 100) / 100),
          ),
          frequency: (s.frequency as Frequency) || 'maandelijks',
          active: s.active !== false,
          notes: sanitizeString(String(s.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('incomeEntries', payload.incomeEntries, (e) => {
      const sourceName = sanitizeString(String(e.sourceName || ''), FIELD_LIMITS.name);
      const amount = Math.min(
        10000000,
        Math.max(-10000000, Math.round((Number(e.amount) || 0) * 100) / 100),
      );
      if (!sourceName || amount === 0) return null;
      return {
        id: typeof e.id === 'string' && e.id ? e.id : makeId('inc'),
        data: {
          ownerId: currentUid,
          propertyId: typeof e.propertyId === 'string' ? e.propertyId : '',
          personId: typeof e.personId === 'string' ? e.personId : '',
          category: (e.category as IncomeCategory) || (e.propertyId ? 'huur' : 'diverse'),
          sourceId: typeof e.sourceId === 'string' ? e.sourceId : '',
          sourceName,
          amount,
          date: sanitizeDate(String(e.date || getTodayISO())),
          notes: sanitizeString(String(e.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('savingsReturns', payload.savingsReturns, (r) => {
      const productId = typeof r.productId === 'string' ? r.productId : '';
      if (!productId) return null;
      const date = sanitizeDate(String(r.date || getTodayISO()));
      return {
        id: typeof r.id === 'string' && r.id ? r.id : makeId('ret'),
        data: {
          ownerId: currentUid,
          productId,
          entryType: (r.entryType as SavingsReturnType) || 'kwartaalrendement',
          year: Math.min(2100, Math.max(2000, Math.round(Number(r.year) || Number(date.slice(0, 4))))),
          quarter: Math.min(4, Math.max(0, Math.round(Number(r.quarter) || 0))),
          date,
          amount: Math.round((Number(r.amount) || 0) * 100) / 100,
          balanceAfter: Math.max(0, Math.round((Number(r.balanceAfter) || 0) * 100) / 100),
          notes: sanitizeString(String(r.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('expenseDefinitions', payload.expenseDefinitions, (d) => {
      const name = sanitizeString(String(d.name || ''), FIELD_LIMITS.name);
      if (!name) return null;
      return {
        id: typeof d.id === 'string' && d.id ? d.id : makeId('expdef'),
        data: {
          ownerId: currentUid,
          name,
          category: (d.category as ExpenseCategory) || 'overig',
          defaultAmount: Math.round((Number(d.defaultAmount) || 0) * 100) / 100,
          frequency: (d.frequency as ExpenseFrequency) || 'maandelijks',
          propertyId: typeof d.propertyId === 'string' ? d.propertyId : '',
          vehicleId: typeof d.vehicleId === 'string' ? d.vehicleId : '',
          active: d.active !== false,
          notes: sanitizeString(String(d.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('expenseEntries', payload.expenseEntries, (e) => {
      const name = sanitizeString(String(e.name || ''), FIELD_LIMITS.name);
      const amount = Math.round((Number(e.amount) || 0) * 100) / 100;
      if (!name || amount === 0) return null;
      return {
        id: typeof e.id === 'string' && e.id ? e.id : makeId('exp'),
        data: {
          ownerId: currentUid,
          definitionId: typeof e.definitionId === 'string' ? e.definitionId : '',
          name,
          category: (e.category as ExpenseCategory) || 'overig',
          amount,
          date: sanitizeDate(String(e.date || getTodayISO())),
          propertyId: typeof e.propertyId === 'string' ? e.propertyId : '',
          vehicleId: typeof e.vehicleId === 'string' ? e.vehicleId : '',
          notes: sanitizeString(String(e.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    await writeCollection('fuelLogs', payload.fuelLogs, (f) => {
      const vehicleId = typeof f.vehicleId === 'string' ? f.vehicleId : '';
      const amount = Number(f.amount) || 0;
      if (!vehicleId || amount <= 0) return null;
      return {
        id: typeof f.id === 'string' && f.id ? f.id : makeId('fuel'),
        data: {
          ownerId: currentUid,
          vehicleId,
          date: sanitizeDate(String(f.date || getTodayISO())),
          odometer: Math.max(0, Math.round(Number(f.odometer) || 0)),
          amount: Math.round(amount * 100) / 100,
          liters: Math.max(0, Math.round((Number(f.liters) || 0) * 100) / 100),
          notes: sanitizeString(String(f.notes || ''), FIELD_LIMITS.notes),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      };
    });

    showToast(`JSON back-up hersteld (${total} gegevens)`);
    return total;
  };

  const value = useMemo<FinanceContextValue>(
    () => ({
      authMode: 'firebase',
      isStandaloneOnly: false,
      setAuthMode,
      standaloneHasAccounts: null,
      user: user
        ? {
            uid: user.uid,
            displayName: user.displayName,
            email: user.email,
          }
        : null,
      authReady,
      dataLoading,
      profile,
      persons,
      properties,
      incomeSources,
      incomeEntries,
      savingsProducts,
      savingsReturns,
      expenseDefinitions,
      expenseEntries,
      vehicles,
      fuelLogs,
      toastMessage,
      showToast,
      signInWithGoogle,
      loginWithPassword,
      registerAccount,
      changePassword,
      signOut,
      initializeWorkspace,
      restoreBackupFromJSON,
      refreshWorkspace: async () => {},
      getAuthHeaders: () => ({}),
      addPerson,
      updatePerson,
      deletePerson,
      addProperty,
      updateProperty,
      deleteProperty,
      addIncomeSource,
      updateIncomeSource,
      deleteIncomeSource,
      addIncomeEntry,
      updateIncomeEntry,
      bookMultipleIncomeEntries,
      deleteIncomeEntry,
      addSavingsProduct,
      updateSavingsProduct,
      deleteSavingsProduct,
      addSavingsReturn,
      updateSavingsReturn,
      deleteSavingsReturn,
      addExpenseDefinition,
      updateExpenseDefinition,
      deleteExpenseDefinition,
      addExpenseEntry,
      updateExpenseEntry,
      deleteExpenseEntry,
      addVehicle,
      updateVehicle,
      deleteVehicle,
      addFuelLog,
      updateFuelLog,
      deleteFuelLog,
      importIncomeEntries,
      importSavingsReturns,
      importExpenseEntries,
      importFuelLogs,
    }),
    [
      setAuthMode,
      user,
      authReady,
      dataLoading,
      profile,
      persons,
      properties,
      incomeSources,
      incomeEntries,
      savingsProducts,
      savingsReturns,
      expenseDefinitions,
      expenseEntries,
      vehicles,
      fuelLogs,
      toastMessage,
    ],
  );

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}
