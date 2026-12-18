import { jsPDF } from 'jspdf';
import type { HomeworkSession, LearnerProfile } from '../types/akili';

function sanitizePdfText(value: string | undefined | null): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function drawCheckMark(doc: jsPDF, x: number, y: number, color: [number, number, number]) {
  doc.setDrawColor(color[0], color[1], color[2]);
  doc.setLineWidth(0.75);
  doc.line(x, y + 2.2, x + 1.8, y + 4.2);
  doc.line(x + 1.8, y + 4.2, x + 5.2, y);
}

function drawCrossMark(doc: jsPDF, x: number, y: number, color: [number, number, number]) {
  doc.setDrawColor(color[0], color[1], color[2]);
  doc.setLineWidth(0.75);
  doc.line(x, y, x + 4.2, y + 4.2);
  doc.line(x + 4.2, y, x, y + 4.2);
}

export function getTeacherRemark(finalPct: number, fixedCount: number): string {
  if (finalPct === 100 && fixedCount > 0) {
    return 'Excellent work! Every correction was fixed accurately for a full score.';
  }
  if (finalPct === 100) {
    return 'Outstanding! Full marks on the entire assignment.';
  }
  if (finalPct >= 80) {
    return fixedCount > 0
      ? 'Very good effort! Strong understanding and great improvement on your corrections.'
      : 'Very good work! Keep up the careful step-by-step method.';
  }
  if (finalPct >= 60) {
    return 'Good effort! Review the noted corrections once more to lock in the method.';
  }
  return 'Keep going! Practice the highlighted steps with extra examples to build confidence.';
}

export function downloadTeacherMarkedPdf(session: HomeworkSession, learner: LearnerProfile): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;

  const initialScore = session.initialScore ?? 0;
  const finalScore = session.finalScore ?? initialScore;
  const maxScore = Math.max(1, session.maxScore || session.questions.length || 1);
  const initialPct = Math.round((initialScore / maxScore) * 100);
  const finalPct = Math.round((finalScore / maxScore) * 100);

  const firstTryRight = session.questions.filter((q) => q.isCorrectInitial).length;
  const fixedInCorrections = session.questions.filter(
    (q) => !q.isCorrectInitial && q.isCorrectFinal
  ).length;
  const needsMorePractice = session.questions.filter((q) => !q.isCorrectFinal).length;

  let y = 16;

  // Top Header Left: School / Learner Details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(5, 150, 105);
  doc.text('AKILISMART  |  TEACHER-MARKED ASSIGNMENT', margin, y);

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(sanitizePdfText(session.title), contentWidth - 48);
  doc.text(titleLines.slice(0, 2), margin, y);

  const titleBottomY = y + Math.min(2, titleLines.length) * 6.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    sanitizePdfText(`Learner: ${learner.name}   |   ${learner.grade}   |   Subject: ${session.subjectName}`),
    margin,
    titleBottomY + 1
  );
  doc.text(
    sanitizePdfText(`Marked on: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}`),
    margin,
    titleBottomY + 6.5
  );

  // Top Header Right: Red-Ink Teacher Stamp Box
  const stampW = 44;
  const stampH = 26;
  const stampX = pageWidth - margin - stampW;
  const stampY = 14;
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(185, 28, 28);
  doc.setLineWidth(0.7);
  doc.roundedRect(stampX, stampY, stampW, stampH, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(185, 28, 28);
  doc.text('FINAL SCORE', stampX + stampW / 2, stampY + 5.5, { align: 'center' });

  doc.setFontSize(16);
  doc.text(`${finalScore} / ${maxScore}`, stampX + stampW / 2, stampY + 13.5, { align: 'center' });

  doc.setFontSize(10);
  doc.text(`(${finalPct}%)`, stampX + stampW / 2, stampY + 19, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(127, 29, 29);
  doc.text(`1st try: ${initialScore}/${maxScore} (${initialPct}%)`, stampX + stampW / 2, stampY + 23.8, {
    align: 'center',
  });

  y = Math.max(titleBottomY + 11, stampY + stampH + 5);

  // Teacher Remark & Whole Assignment Summary Card
  const remarkText = getTeacherRemark(finalPct, fixedInCorrections);
  const summaryStats = sanitizePdfText(
    `1st Try Correct: ${firstTryRight}   |   Fixed in Corrections: ${fixedInCorrections}   |   Needs Practice: ${needsMorePractice}`
  );
  const methodLine = session.methodSummary
    ? sanitizePdfText(`Method Checked: ${session.methodSummary}`)
    : '';
  const remarkLines = doc.splitTextToSize(sanitizePdfText(`Teacher Remark: ${remarkText}`), contentWidth - 8);
  const methodLines = methodLine ? doc.splitTextToSize(methodLine, contentWidth - 8).slice(0, 2) : [];

  const summaryBoxHeight = 14 + remarkLines.length * 4.8 + methodLines.length * 4.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentWidth, summaryBoxHeight, 2, 2, 'FD');

  let boxY = y + 5.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(summaryStats, margin + 4, boxY);

  boxY += 5.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(185, 28, 28);
  doc.text(remarkLines, margin + 4, boxY);
  boxY += remarkLines.length * 4.8;

  if (methodLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(methodLines, margin + 4, boxY + 0.5);
  }

  y += summaryBoxHeight + 7;

  // Question-by-Question Teacher Marking Section
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Question-by-Question Marking', margin, y);
  y += 4;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5;

  session.questions.forEach((q, idx) => {
    const promptStr = sanitizePdfText(`Q${idx + 1}. ${q.prompt}`);
    const promptLines = doc.splitTextToSize(promptStr, contentWidth - 26);

    const firstTryText = sanitizePdfText(`1st Try: ${q.studentAnswer || '(no answer)'}`);
    const firstTryLines = doc.splitTextToSize(firstTryText, contentWidth - 10);

    const secondTryText = !q.isCorrectInitial
      ? sanitizePdfText(`2nd Try (Correction): ${q.correctionAnswer || '(no answer)'}`)
      : '';
    const secondTryLines = secondTryText
      ? doc.splitTextToSize(secondTryText, contentWidth - 10)
      : [];

    const rescueTryText = q.rescueAnswer
      ? sanitizePdfText(`Multiple-Choice Try: ${q.rescueAnswer}`)
      : '';
    const rescueTryLines = rescueTryText
      ? doc.splitTextToSize(rescueTryText, contentWidth - 10)
      : [];

    const noteText = q.feedback ? sanitizePdfText(`Teacher Note: ${q.feedback}`) : '';
    const noteLines = noteText ? doc.splitTextToSize(noteText, contentWidth - 10) : [];

    const blockHeight =
      promptLines.length * 4.8 +
      firstTryLines.length * 4.5 +
      secondTryLines.length * 4.5 +
      rescueTryLines.length * 4.5 +
      noteLines.length * 4.4 +
      9;

    if (y + blockHeight > pageHeight - 18) {
      doc.addPage();
      y = 18;
    }

    // Question Header + Teacher Tick/Cross + Score
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(promptLines, margin, y);

    const points = q.points || 1;
    const earned = q.isCorrectFinal ? points : 0;
    const markColor: [number, number, number] = q.isCorrectInitial
      ? [5, 150, 105]
      : q.isCorrectFinal
      ? [2, 132, 199]
      : [220, 38, 38];

    if (q.isCorrectFinal) {
      drawCheckMark(doc, pageWidth - margin - 20, y - 3.6, markColor);
    } else {
      drawCrossMark(doc, pageWidth - margin - 20, y - 3.6, markColor);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(markColor[0], markColor[1], markColor[2]);
    doc.text(`${earned}/${points}`, pageWidth - margin, y, { align: 'right' });

    y += promptLines.length * 4.8 + 1;

    // 1st Try Line
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (q.isCorrectInitial) {
      doc.setTextColor(6, 95, 70);
    } else {
      doc.setTextColor(153, 27, 27);
    }
    doc.text(firstTryLines, margin + 4, y);
    y += firstTryLines.length * 4.5;

    // Correction Line (if missed initially)
    if (secondTryLines.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      if (q.isCorrectFinal && !q.rescueAnswer) {
        doc.setTextColor(2, 132, 199);
      } else {
        doc.setTextColor(185, 28, 28);
      }
      doc.text(secondTryLines, margin + 4, y);
      y += secondTryLines.length * 4.5;
    }

    // Multiple-Choice Rescue Try Line (if used after 2nd try miss)
    if (rescueTryLines.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      if (q.isCorrectFinal) {
        doc.setTextColor(2, 132, 199);
      } else {
        doc.setTextColor(185, 28, 28);
      }
      doc.text(rescueTryLines, margin + 4, y);
      y += rescueTryLines.length * 4.5;
    }

    // Teacher Feedback Line
    if (noteLines.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(noteLines, margin + 4, y);
      y += noteLines.length * 4.4;
    }

    y += 2;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;
  });

  // Page numbers & Teacher-marked footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('AkiliSmart Marked Assignment Sheet', margin, pageHeight - 9);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 9, { align: 'right' });
  }

  const safeSlug = `${learner.name}-${session.subjectName}-marked`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  doc.save(`${safeSlug || 'akilismart-marked-assignment'}.pdf`);
}
