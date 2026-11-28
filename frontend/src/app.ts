import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Api } from './api';
import { Briefing, BriefingItem, Comment, Context, Project, Task, TaskDetail, TaskStatus } from './models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
})
export class AppComponent {
  api = inject(Api);
  context = signal<Context | null>(null);
  projects = signal<Project[]>([]);
  project = signal<Project | null>(null);
  tasks = signal<Task[]>([]);
  detail = signal<TaskDetail | null>(null);
  loading = signal(false);
  saving = signal(false);
  error = signal('');
  notice = signal('');
  status = '';
  search = '';
  comment = '';
  creating = signal(false);
  screen = signal<'project' | 'briefing'>('briefing');
  briefing = signal<Briefing | null>(null);
  briefingLoading = signal(false);
  briefingPeriod: '24h' | '3d' | '7d' = '7d';
  briefingPage = 1;
  hideArchived = true;
  draft = this.emptyDraft();
  private generation = 0;
  private detailGeneration = 0;
  readonly statuses: { value: TaskStatus; label: string }[] = [
    { value: 'open', label: 'Открыта' }, { value: 'in_progress', label: 'В работе' },
    { value: 'blocked', label: 'Заблокирована' }, { value: 'done', label: 'Готово' },
  ];

  constructor() { void this.load(); }

  async load(): Promise<void> {
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    this.closeDetail();
    try {
      const [context, projects] = await Promise.all([
        this.api.request<Context>('/context'), this.api.request<Project[]>('/projects'),
      ]);
      if (generation !== this.generation) return;
      this.context.set(context);
      this.projects.set(projects);
      if (this.screen() === 'briefing') {
        await this.selectBriefing();
      } else {
        const project = projects.find(p => p.id === this.project()?.id) ?? projects[0];
        if (project) await this.selectProject(project);
      }
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  switchUser(value: string): void {
    this.api.userId = Number(value);
    this.project.set(null);
    this.projects.set([]);
    this.tasks.set([]);
    this.context.set(null);
    this.briefing.set(null);
    this.screen.set('briefing');
    this.notice.set('');
    void this.load();
  }

  async selectBriefing(): Promise<void> {
    this.screen.set('briefing');
    this.briefingPage = 1;
    this.error.set('');
    this.notice.set('');
    this.closeDetail();
    await this.loadBriefing();
  }

  async loadBriefing(): Promise<void> {
    this.briefingLoading.set(true);
    this.error.set('');
    try {
      const data = await this.api.request<Briefing>('/briefing', 'GET', undefined, {
        period: this.briefingPeriod,
        page: this.briefingPage,
        limit: 20,
        hide_archived: this.hideArchived,
      });
      this.briefing.set(data);
    } catch (error) {
      this.fail(error);
    } finally {
      this.briefingLoading.set(false);
    }
  }

  async applyBriefingFilters(): Promise<void> {
    this.briefingPage = 1;
    await this.loadBriefing();
  }

  async briefingNextPage(): Promise<void> {
    const current = this.briefing();
    if (!current?.has_more || this.briefingLoading()) return;
    this.briefingPage += 1;
    await this.loadBriefing();
  }

  async briefingPrevPage(): Promise<void> {
    if (this.briefingPage <= 1 || this.briefingLoading()) return;
    this.briefingPage -= 1;
    await this.loadBriefing();
  }

  async openFromBriefing(item: BriefingItem): Promise<void> {
    const project = this.projects().find(p => p.id === item.project_id);
    if (!project) {
      this.error.set('Проект недоступен');
      return;
    }
    this.screen.set('project');
    await this.selectProject(project);
    await this.openTask({ id: item.task_id } as Task);
  }

  async selectProject(project: Project): Promise<void> {
    this.screen.set('project');
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    this.project.set(project);
    this.tasks.set([]);
    this.status = '';
    this.search = '';
    this.closeDetail();
    try {
      const tasks = await this.api.request<Task[]>(`/projects/${project.id}/tasks`);
      if (generation === this.generation) this.tasks.set(tasks);
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  filteredTasks(): Task[] {
    return this.tasks().filter(task => (!this.status || task.status === this.status)
      && task.title.toLocaleLowerCase('ru').includes(this.search.toLocaleLowerCase('ru')));
  }

  async openTask(task: Task): Promise<void> {
    const generation = ++this.detailGeneration;
    this.error.set('');
    this.creating.set(false);
    this.detail.set(null);
    try {
      const detail = await this.api.request<TaskDetail>(`/tasks/${task.id}`);
      if (generation !== this.detailGeneration) return;
      this.detail.set(detail);
      this.comment = '';
      this.draft = {
        title: detail.title, description: detail.description, status: detail.status,
        assignee_id: detail.assignee_id,
        due_at: detail.due_at ? detail.due_at.slice(0, 16) : '',
      };
    } catch (error) {
      if (generation === this.detailGeneration) this.fail(error);
    }
  }

  closeDetail(): void {
    ++this.detailGeneration;
    this.detail.set(null);
    this.creating.set(false);
    this.comment = '';
  }

  createTask(): void {
    this.closeDetail();
    this.draft = this.emptyDraft();
    this.creating.set(true);
  }

  async saveTask(): Promise<void> {
    const project = this.project();
    if (!project || this.saving()) return;
    const userId = this.api.userId;
    const generation = this.detailGeneration;
    const existing = this.detail();
    this.saving.set(true);
    this.error.set('');
    try {
      const data = {
        ...this.draft,
        due_at: this.draft.due_at ? `${this.draft.due_at}:00Z` : null,
        ...(existing ? { version: existing.version } : {}),
      };
      const task = await this.api.request<Task>(existing ? `/tasks/${existing.id}` : `/projects/${project.id}/tasks`, existing ? 'PATCH' : 'POST', data);
      if (userId !== this.api.userId || this.project()?.id !== project.id) return;
      if (!existing) this.projects.update(list => list.map(p => p.id === project.id ? { ...p, task_count: p.task_count + 1 } : p));
      this.tasks.update(list => existing ? list.map(t => t.id === task.id ? task : t) : [...list, task]);
      if (generation === this.detailGeneration) {
        // Saving fields must not erase a comment the user has not sent yet.
        this.detail.set({ ...task, comments: existing?.comments ?? [] });
        this.creating.set(false);
        this.draft = {
          title: task.title, description: task.description, status: task.status,
          assignee_id: task.assignee_id, due_at: task.due_at?.slice(0, 16) ?? '',
        };
        this.notice.set('Задача сохранена');
      }
    } catch (error) { if (generation === this.detailGeneration) this.fail(error); }
    finally { this.saving.set(false); }
  }

  async addComment(): Promise<void> {
    const task = this.detail();
    if (!task || this.saving()) return;
    const generation = this.detailGeneration;
    this.saving.set(true);
    this.error.set('');
    try {
      const comment = await this.api.request<Comment>(`/tasks/${task.id}/comments`, 'POST', { body: this.comment });
      if (generation !== this.detailGeneration) return;
      // Refresh only the discussion: fields may contain unsaved user edits.
      this.detail.update(current => current ? { ...current, comments: [...current.comments, comment] } : current);
      this.comment = '';
      this.notice.set('Комментарий добавлен');
    } catch (error) { if (generation === this.detailGeneration) this.fail(error); }
    finally { this.saving.set(false); }
  }

  statusLabel(status: string): string { return this.statuses.find(s => s.value === status)?.label ?? status; }
  briefingKindLabel(kind: string): string {
    const map: Record<string, string> = {
      blocked: 'Заблокирована',
      overdue: 'Просрочена',
      task_created: 'Новая задача',
      task_updated: 'Изменение',
      status_changed: 'Статус',
      comment_added: 'Комментарий',
    };
    return map[kind] ?? kind;
  }
  briefingSummaryParts(summary: string, kind: string): { prefix: string; emphasis: string } {
    if (kind === 'status_changed') {
      const split = summary.lastIndexOf(' → ');
      if (split !== -1) {
        return { prefix: summary.slice(0, split + 3), emphasis: summary.slice(split + 3) };
      }
    }
    if (kind === 'task_created') {
      const start = summary.indexOf('«');
      if (start !== -1) return { prefix: summary.slice(0, start), emphasis: summary.slice(start) };
    }
    if (kind === 'task_updated' && summary.startsWith('Изменено: ')) {
      return { prefix: 'Изменено: ', emphasis: summary.slice(10) };
    }
    if (kind === 'comment_added') {
      const split = summary.indexOf(': ');
      if (split !== -1) {
        return { prefix: summary.slice(0, split + 2), emphasis: summary.slice(split + 2) };
      }
    }
    if (kind === 'blocked' || kind === 'overdue') {
      return { prefix: '', emphasis: summary };
    }
    return { prefix: summary, emphasis: '' };
  }
  memberCount(count: number): string {
    return this.countLabel(count, 'участник', 'участника', 'участников');
  }
  taskCount(count: number): string {
    return this.countLabel(count, 'задача', 'задачи', 'задач');
  }
  userName(id: number | null): string { return this.context()?.users.find(u => u.id === id)?.name ?? 'Не назначен'; }
  private countLabel(count: number, one: string, few: string, many: string): string {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} ${few}`;
    return `${count} ${many}`;
  }
  private fail(error: unknown): void { this.error.set(error instanceof Error ? error.message : 'Не удалось выполнить запрос'); }
  private emptyDraft(): { title: string; description: string; status: TaskStatus; assignee_id: number | null; due_at: string } {
    return { title: '', description: '', status: 'open', assignee_id: null, due_at: '' };
  }
}
